//! Whether the operating system is set to dark mode, read before a window is created so that it first appears with
//! the right background instead of flashing white while the page loads.
use tauri::window::Color;
use tauri::Theme;

/// The background of the app's default themes (`--fo-editor`), light and dark.
const LIGHT_BACKGROUND: Color = Color(0xff, 0xff, 0xff, 0xff);
const DARK_BACKGROUND: Color = Color(0x0d, 0x11, 0x17, 0xff);

/// The system's light or dark mode, and the background a window should open with in it.
pub fn startup_look() -> (Theme, Color) {
    look(prefers_dark())
}

pub(crate) fn look(dark: bool) -> (Theme, Color) {
    if dark { (Theme::Dark, DARK_BACKGROUND) } else { (Theme::Light, LIGHT_BACKGROUND) }
}

/// A `#rrggbb` color, as the app's themes write them.
pub(crate) fn parse_hex(value: &str) -> Option<Color> {
    let hex = value.trim().strip_prefix('#').filter(|hex| hex.len() == 6)?;
    let part = |index: usize| u8::from_str_radix(hex.get(index..index + 2)?, 16).ok();
    Some(Color(part(0)?, part(2)?, part(4)?, 0xff))
}

/// Whether the system is set to dark mode. Light when it cannot be told.
pub fn prefers_dark() -> bool {
    platform::prefers_dark().unwrap_or(false)
}

#[cfg(all(unix, not(target_os = "macos")))]
mod platform {
    use std::path::Path;
    use std::process::Command;

    fn setting(schema: &str, key: &str) -> Option<String> {
        let output = Command::new("gsettings").args(["get", schema, key]).output().ok()?;
        let value = String::from_utf8(output.stdout).ok()?;
        let value = value.trim().trim_matches('\'').to_string();
        (output.status.success() && !value.is_empty()).then_some(value)
    }

    /// `prefer-dark` or `prefer-light`; anything else (such as `default`) says nothing.
    fn color_scheme(value: Option<String>) -> Option<bool> {
        match value?.as_str() {
            "prefer-dark" => Some(true),
            "prefer-light" => Some(false),
            _ => None,
        }
    }

    /// Themes without a separate color scheme setting say so in their name: Mint-Y-Dark, Adwaita-dark, Breeze Dark.
    fn dark_name(name: Option<String>) -> Option<bool> {
        name.map(|name| name.to_ascii_lowercase().contains("dark"))
    }

    fn kde_color_scheme(file: &Path) -> Option<String> {
        let text = std::fs::read_to_string(file).ok()?;
        let mut in_general = false;
        for line in text.lines().map(str::trim) {
            if line.starts_with('[') {
                in_general = line == "[General]";
            } else if in_general {
                if let Some(value) = line.strip_prefix("ColorScheme=") {
                    return Some(value.to_string());
                }
            }
        }
        None
    }

    pub fn prefers_dark() -> Option<bool> {
        if let Some(dark) = dark_name(std::env::var("GTK_THEME").ok().filter(|theme| !theme.is_empty())) {
            return Some(dark);
        }
        let desktop = std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default().to_ascii_lowercase();
        if desktop.contains("kde") {
            return dark_name(kde_color_scheme(&dirs::config_dir()?.join("kdeglobals")));
        }
        if desktop.contains("xfce") {
            let output = Command::new("xfconf-query").args(["-c", "xsettings", "-p", "/Net/ThemeName"]).output().ok()?;
            return dark_name(String::from_utf8(output.stdout).ok().filter(|name| !name.trim().is_empty()));
        }
        // Linux Mint keeps its own light/dark choice; GNOME and the desktops built on it use the second.
        color_scheme(setting("org.x.apps.portal", "color-scheme"))
            .or_else(|| color_scheme(setting("org.gnome.desktop.interface", "color-scheme")))
            .or_else(|| {
                let schema = if desktop.contains("cinnamon") {
                    "org.cinnamon.desktop.interface"
                } else if desktop.contains("mate") {
                    "org.mate.interface"
                } else {
                    "org.gnome.desktop.interface"
                };
                dark_name(setting(schema, "gtk-theme"))
            })
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn reads_scheme_and_theme_names() {
            assert_eq!(color_scheme(Some("prefer-dark".into())), Some(true));
            assert_eq!(color_scheme(Some("default".into())), None);
            assert_eq!(dark_name(Some("Mint-Y-Dark-Blue".into())), Some(true));
            assert_eq!(dark_name(Some("Mint-Y-Blue".into())), Some(false));
        }
    }
}

#[cfg(target_os = "macos")]
mod platform {
    /// `AppleInterfaceStyle` is `Dark` in dark mode and missing in light mode.
    pub fn prefers_dark() -> Option<bool> {
        let output = std::process::Command::new("defaults").args(["read", "-g", "AppleInterfaceStyle"]).output().ok()?;
        Some(String::from_utf8_lossy(&output.stdout).trim().eq_ignore_ascii_case("dark"))
    }
}

#[cfg(windows)]
mod platform {
    use windows::core::w;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};

    /// Apps are dark when `AppsUseLightTheme` is 0.
    pub fn prefers_dark() -> Option<bool> {
        let mut value: u32 = 1;
        let mut size = std::mem::size_of::<u32>() as u32;
        // SAFETY: the buffer is a u32 and its size is passed with it.
        let result = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                w!(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"),
                w!("AppsUseLightTheme"),
                RRF_RT_REG_DWORD,
                None,
                Some((&raw mut value).cast()),
                Some(&raw mut size),
            )
        };
        result.is_ok().then_some(value == 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_theme_colors() {
        assert_eq!(parse_hex("#0d1117"), Some(Color(0x0d, 0x11, 0x17, 0xff)));
        assert_eq!(parse_hex(" #FFFFFF "), Some(Color(0xff, 0xff, 0xff, 0xff)));
        assert_eq!(parse_hex("rgb(0, 0, 0)"), None);
        assert_eq!(parse_hex("#fff"), None);
    }
}
