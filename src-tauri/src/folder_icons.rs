//! `GET /api/files/icon`: the icon the operating system shows for a folder, for the file picker's folder tiles and
//! places, so they look like the user's file manager.
//!
//! - Linux and other freedesktop systems: the desktop's icon theme (such as Mint-Y), searched as the Icon Theme
//!   Specification describes, with the standard names for special folders: `user-home`, `folder-download`, and so on.
//! - macOS: Finder's icon for the folder, from `NSWorkspace`, custom icons included.
//! - Windows: the Shell's icon for the folder, the one File Explorer shows.
//!
//! When there is none, the route answers 404 and the picker shows its own folder icon.

use std::path::{Path, PathBuf};

use axum::extract::Query;
use axum::http::{header, StatusCode};
use axum::response::IntoResponse;
use serde::Deserialize;

use crate::files::allowed;
use crate::server::{ApiError, ApiResult};

/// What a folder is for, which decides its icon.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Role {
    Home,
    Desktop,
    Documents,
    Downloads,
    Pictures,
    Music,
    Videos,
    Templates,
    Public,
    Drive,
    Folder,
}

fn same(path: &Path, special: Option<PathBuf>) -> bool {
    special.and_then(|special| dunce::canonicalize(special).ok()).is_some_and(|special| special == path)
}

fn role(path: &Path) -> Role {
    let roles = [
        (Role::Home, dirs::home_dir()),
        (Role::Desktop, dirs::desktop_dir()),
        (Role::Documents, dirs::document_dir()),
        (Role::Downloads, dirs::download_dir()),
        (Role::Pictures, dirs::picture_dir()),
        (Role::Music, dirs::audio_dir()),
        (Role::Videos, dirs::video_dir()),
        (Role::Templates, dirs::template_dir()),
        (Role::Public, dirs::public_dir()),
    ];
    if let Some((role, _)) = roles.into_iter().find(|(_, special)| same(path, special.clone())) {
        return role;
    }
    let is_drive = if cfg!(windows) {
        path.parent().is_none()
    } else {
        let user = std::env::var("USER").unwrap_or_default();
        let parent = path.parent();
        parent.is_some_and(|parent| {
            parent == Path::new("/Volumes") || parent == Path::new("/mnt") || parent == Path::new("/media").join(&user) || parent == Path::new("/run/media").join(&user)
        })
    };
    if is_drive { Role::Drive } else { Role::Folder }
}

#[derive(Deserialize)]
pub struct IconQuery {
    path: String,
    /// Pixels on a side: the size shown times the screen's pixel ratio.
    size: Option<u32>,
}

pub async fn icon(Query(query): Query<IconQuery>) -> ApiResult {
    let (path, _) = allowed(&query.path)?;
    if !path.is_dir() {
        return Err(ApiError::BadRequest("Only folders have folder icons."));
    }
    let size = query.size.unwrap_or(256).clamp(16, 512);
    let found = tokio::task::spawn_blocking(move || system_icon(&path, role(&path), size))
        .await
        .map_err(|error| ApiError::Internal(error.to_string()))?;
    let (bytes, content_type) = found.ok_or(ApiError::Failed(StatusCode::NOT_FOUND, "The system has no icon for this folder."))?;
    // Icon themes rarely change; a few minutes keeps a folder's tiles quick without hiding a new theme for long.
    Ok(([(header::CONTENT_TYPE, content_type), (header::CACHE_CONTROL, "private, max-age=300")], bytes).into_response())
}

#[cfg(all(unix, not(target_os = "macos")))]
fn system_icon(path: &Path, role: Role, size: u32) -> Option<(Vec<u8>, &'static str)> {
    let _ = path;
    let file = icon_theme::lookup(icon_theme::names(role), size)?;
    let content_type = if file.extension().is_some_and(|extension| extension == "svg") { "image/svg+xml" } else { "image/png" };
    Some((std::fs::read(file).ok()?, content_type))
}

#[cfg(target_os = "macos")]
fn system_icon(path: &Path, role: Role, size: u32) -> Option<(Vec<u8>, &'static str)> {
    let _ = role;
    Some((finder::icon(path, size)?, "image/png"))
}

#[cfg(windows)]
fn system_icon(path: &Path, role: Role, size: u32) -> Option<(Vec<u8>, &'static str)> {
    let _ = role;
    Some((crate::thumbnails::shell_icon(path, size)?, "image/png"))
}

/// The Icon Theme Specification: https://specifications.freedesktop.org/icon-theme-spec/latest/
#[cfg(all(unix, not(target_os = "macos")))]
mod icon_theme {
    use std::collections::HashMap;
    use std::fs;
    use std::path::PathBuf;
    use std::process::Command;
    use std::sync::{Arc, LazyLock, Mutex};
    use std::time::{Duration, Instant};

    use super::Role;

    /// Icon names to try in order: the most specific first, then the generic folder.
    pub(super) fn names(role: Role) -> &'static [&'static str] {
        match role {
            Role::Home => &["user-home", "folder-home", "folder"],
            Role::Desktop => &["user-desktop", "folder-desktop", "folder"],
            Role::Documents => &["folder-documents", "folder"],
            Role::Downloads => &["folder-download", "folder-downloads", "folder"],
            Role::Pictures => &["folder-pictures", "folder-images", "folder"],
            Role::Music => &["folder-music", "folder"],
            Role::Videos => &["folder-videos", "folder"],
            Role::Templates => &["folder-templates", "folder"],
            Role::Public => &["folder-publicshare", "folder"],
            Role::Drive => &["drive-removable-media", "drive-harddisk", "folder"],
            Role::Folder => &["folder"],
        }
    }

    fn setting(schema: &str, key: &str) -> Option<String> {
        let output = Command::new("gsettings").args(["get", schema, key]).output().ok()?;
        let value = String::from_utf8(output.stdout).ok()?;
        let value = value.trim().trim_matches('\'').to_string();
        (output.status.success() && !value.is_empty()).then_some(value)
    }

    fn ini_value(file: PathBuf, section: &str, key: &str) -> Option<String> {
        let text = fs::read_to_string(file).ok()?;
        let mut in_section = false;
        for line in text.lines().map(str::trim) {
            if line.starts_with('[') {
                in_section = line == format!("[{section}]");
            } else if in_section {
                if let Some(value) = line.strip_prefix(key).and_then(|rest| rest.trim_start().strip_prefix('=')) {
                    return Some(value.trim().to_string()).filter(|value| !value.is_empty());
                }
            }
        }
        None
    }

    /// The icon theme the desktop uses, from its own settings.
    fn current_theme() -> String {
        let desktop = std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default().to_ascii_lowercase();
        let config = dirs::config_dir().unwrap_or_default();
        let from_desktop = if desktop.contains("cinnamon") {
            setting("org.cinnamon.desktop.interface", "icon-theme")
        } else if desktop.contains("mate") {
            setting("org.mate.interface", "icon-theme")
        } else if desktop.contains("kde") {
            ini_value(config.join("kdeglobals"), "Icons", "Theme").or(Some("breeze".into()))
        } else if desktop.contains("xfce") {
            Command::new("xfconf-query").args(["-c", "xsettings", "-p", "/Net/IconThemeName"]).output().ok()
                .and_then(|output| String::from_utf8(output.stdout).ok()).map(|name| name.trim().to_string()).filter(|name| !name.is_empty())
        } else {
            None
        };
        from_desktop
            .or_else(|| setting("org.gnome.desktop.interface", "icon-theme"))
            .or_else(|| ini_value(config.join("gtk-3.0/settings.ini"), "Settings", "gtk-icon-theme-name"))
            .unwrap_or_else(|| "hicolor".into())
    }

    /// The theme, asked for at most every few seconds rather than for every icon.
    fn theme_name() -> String {
        static CURRENT: LazyLock<Mutex<Option<(Instant, String)>>> = LazyLock::new(Default::default);
        let mut current = CURRENT.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        match &*current {
            Some((checked, name)) if checked.elapsed() < Duration::from_secs(10) => name.clone(),
            _ => {
                let name = current_theme();
                *current = Some((Instant::now(), name.clone()));
                name
            }
        }
    }

    /// Where themes are installed, the user's first.
    fn base_folders() -> Vec<PathBuf> {
        let home = dirs::home_dir();
        let data_home = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).or_else(|| home.as_ref().map(|home| home.join(".local/share")));
        let data_dirs = std::env::var("XDG_DATA_DIRS").ok().filter(|dirs| !dirs.is_empty()).unwrap_or_else(|| "/usr/local/share:/usr/share".into());
        home.map(|home| home.join(".icons"))
            .into_iter()
            .chain(data_home.map(|data| data.join("icons")))
            .chain(data_dirs.split(':').map(|dir| PathBuf::from(dir).join("icons")))
            .collect()
    }

    #[derive(Clone, Copy, PartialEq)]
    enum Kind {
        Fixed,
        Scalable,
        Threshold,
    }

    struct Folder {
        path: String,
        size: u32,
        scale: u32,
        kind: Kind,
        min: u32,
        max: u32,
        threshold: u32,
    }

    impl Folder {
        /// How far this folder's icons are from the size wanted, as the specification measures it.
        fn distance(&self, size: u32) -> u32 {
            let (low, high) = match self.kind {
                Kind::Fixed => (self.size, self.size),
                Kind::Scalable => (self.min, self.max),
                Kind::Threshold => (self.size.saturating_sub(self.threshold), self.size + self.threshold),
            };
            let (low, high) = (low * self.scale, high * self.scale);
            if size < low { low - size } else { size.saturating_sub(high) }
        }
    }

    struct Theme {
        inherits: Vec<String>,
        folders: Vec<Folder>,
    }

    fn parse_theme(text: &str) -> Theme {
        let mut sections: HashMap<String, HashMap<String, String>> = HashMap::new();
        let mut current = String::new();
        for line in text.lines().map(str::trim) {
            if let Some(name) = line.strip_prefix('[').and_then(|line| line.strip_suffix(']')) {
                current = name.to_string();
            } else if let Some((key, value)) = line.split_once('=') {
                sections.entry(current.clone()).or_default().insert(key.trim().to_string(), value.trim().to_string());
            }
        }
        let main = sections.get("Icon Theme").cloned().unwrap_or_default();
        let list = |key: &str| -> Vec<String> {
            main.get(key).map(|value| value.split(',').map(str::trim).filter(|item| !item.is_empty()).map(str::to_string).collect()).unwrap_or_default()
        };
        let folders = list("Directories")
            .into_iter()
            .chain(list("ScaledDirectories"))
            .filter_map(|path| {
                let section = sections.get(&path)?;
                let number = |key: &str| section.get(key).and_then(|value| value.parse::<u32>().ok());
                let size = number("Size")?;
                let kind = match section.get("Type").map(String::as_str) {
                    Some("Fixed") => Kind::Fixed,
                    Some("Scalable") => Kind::Scalable,
                    _ => Kind::Threshold,
                };
                Some(Folder {
                    path,
                    size,
                    scale: number("Scale").unwrap_or(1).max(1),
                    kind,
                    min: number("MinSize").unwrap_or(size),
                    max: number("MaxSize").unwrap_or(size),
                    threshold: number("Threshold").unwrap_or(2),
                })
            })
            .collect();
        Theme { inherits: list("Inherits"), folders }
    }

    /// A theme's description, read once and kept: installed themes rarely change while the app runs.
    fn theme(name: &str) -> Option<Arc<Theme>> {
        static THEMES: LazyLock<Mutex<HashMap<String, Option<Arc<Theme>>>>> = LazyLock::new(Default::default);
        let mut themes = THEMES.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        themes
            .entry(name.to_string())
            .or_insert_with(|| {
                let text = base_folders().into_iter().find_map(|base| fs::read_to_string(base.join(name).join("index.theme")).ok())?;
                Some(Arc::new(parse_theme(&text)))
            })
            .clone()
    }

    /// The theme and the themes it inherits from, in the order to search them, ending with hicolor.
    fn theme_chain(name: &str) -> Vec<(String, Arc<Theme>)> {
        let mut chain: Vec<(String, Arc<Theme>)> = Vec::new();
        let mut queue = vec![name.to_string()];
        while let Some(next) = (!queue.is_empty()).then(|| queue.remove(0)) {
            if chain.iter().any(|(seen, _)| *seen == next) {
                continue;
            }
            if let Some(theme) = theme(&next) {
                queue.splice(0..0, theme.inherits.iter().cloned());
                chain.push((next, theme));
            }
        }
        if !chain.iter().any(|(seen, _)| seen == "hicolor") {
            if let Some(theme) = theme("hicolor") {
                chain.push(("hicolor".into(), theme));
            }
        }
        chain
    }

    /// The closest-sized icon with this name in one theme.
    fn find_in_theme(name: &str, theme_name: &str, theme: &Theme, size: u32, bases: &[PathBuf]) -> Option<PathBuf> {
        let mut best: Option<(u32, PathBuf)> = None;
        for folder in &theme.folders {
            let distance = folder.distance(size);
            if best.as_ref().is_some_and(|(closest, _)| *closest <= distance) {
                continue;
            }
            for base in bases {
                let found = ["png", "svg"].iter().map(|extension| base.join(theme_name).join(&folder.path).join(format!("{name}.{extension}"))).find(|file| file.is_file());
                if let Some(file) = found {
                    best = Some((distance, file));
                    break;
                }
            }
            if best.as_ref().is_some_and(|(closest, _)| *closest == 0) {
                break;
            }
        }
        best.map(|(_, file)| file)
    }

    /// The icon file for the first of `names` the current theme, or a theme it inherits from, has.
    pub(super) fn lookup(names: &[&str], size: u32) -> Option<PathBuf> {
        let theme_name = theme_name();
        let key = format!("{theme_name}\n{}\n{size}", names.join(","));
        static FOUND: LazyLock<Mutex<HashMap<String, Option<PathBuf>>>> = LazyLock::new(Default::default);
        if let Some(found) = FOUND.lock().ok().and_then(|found| found.get(&key).cloned()) {
            return found;
        }
        let bases = base_folders();
        let chain = theme_chain(&theme_name);
        let found = names.iter().find_map(|name| {
            chain.iter().find_map(|(theme_name, theme)| find_in_theme(name, theme_name, theme, size, &bases)).or_else(|| {
                ["png", "svg"].iter().map(|extension| PathBuf::from(format!("/usr/share/pixmaps/{name}.{extension}"))).find(|file| file.is_file())
            })
        });
        if let Ok(mut cache) = FOUND.lock() {
            cache.insert(key, found.clone());
        }
        found
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn picks_the_closest_size() {
            let theme = parse_theme(
                "[Icon Theme]\nInherits=Base,hicolor\nDirectories=places/16,places/128@2x,scalable/places\n\n\
                 [places/16]\nSize=16\nType=Fixed\n\n[places/128@2x]\nSize=128\nScale=2\nType=Fixed\n\n\
                 [scalable/places]\nSize=128\nMinSize=8\nMaxSize=512\nType=Scalable\n",
            );
            assert_eq!(theme.inherits, ["Base", "hicolor"]);
            let distances: Vec<u32> = theme.folders.iter().map(|folder| folder.distance(256)).collect();
            assert_eq!(distances, [240, 0, 0]);
            assert_eq!(theme.folders[1].distance(32), 224);
            assert_eq!(theme.folders[2].distance(4), 4);
        }
    }
}

#[cfg(target_os = "macos")]
mod finder {
    use std::path::Path;

    use objc2::AllocAnyThread;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSWorkspace};
    use objc2_foundation::{NSDictionary, NSPoint, NSRect, NSSize, NSString};

    /// Finder's icon for the folder, drawn at `size` pixels and encoded as a PNG.
    pub fn icon(path: &Path, size: u32) -> Option<Vec<u8>> {
        let size = f64::from(size);
        let workspace = NSWorkspace::sharedWorkspace();
        let image = workspace.iconForFile(&NSString::from_str(path.to_str()?));
        let mut rect = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(size, size));
        // SAFETY: the rectangle outlives the call, and no drawing context or hints are passed.
        let picture = unsafe { image.CGImageForProposedRect_context_hints(&mut rect, None, None) }?;
        let bitmap = NSBitmapImageRep::initWithCGImage(NSBitmapImageRep::alloc(), &picture);
        // SAFETY: an empty dictionary is a valid set of encoding properties.
        let png = unsafe { bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }?;
        Some(png.to_vec())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_special_folders() {
        if let Some(home) = dirs::home_dir().and_then(|home| dunce::canonicalize(home).ok()) {
            assert_eq!(role(&home), Role::Home);
        }
        assert_eq!(role(Path::new("/Volumes/Backup")), Role::Drive);
        assert_eq!(role(Path::new("/mnt/data")), Role::Drive);
    }
}
