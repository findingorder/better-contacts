//! `/api/files/*`: browsing the user's folders for the in-app file picker, which shows card scans as large thumbnails
//! on every platform (the system file dialogs differ, and some can only list names).
//!
//! These routes read the user's disk, so [`only_this_app`] turns away requests from other web pages, and paths are
//! limited to the home folder and mounted drives. Only folders, PDFs, and JPEG, PNG and WebP images are listed or read.

use std::cmp::Reverse;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use axum::extract::{Query, Request};
use axum::http::{header, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::card_scans::image_type;
use crate::server::{no_store, ApiError, ApiResult};

/// Larger than any card scan, small enough to read into memory.
const MAX_FILE_BYTES: u64 = 50_000_000;
/// A folder holding more than this shows only its newest entries.
const MAX_ENTRIES: usize = 2000;

fn is_loopback_host(host: &str) -> bool {
    let name = host.rsplit_once(':').map_or(host, |(name, port)| if port.parse::<u16>().is_ok() { name } else { host });
    matches!(name, "localhost" | "127.0.0.1" | "[::1]")
}

/// Lets through only requests from the app's own pages. The Host check stops DNS rebinding (a web site whose name
/// points at this machine); the Origin and Sec-Fetch-Site checks stop other sites' pages, including `<img>` tags.
pub async fn only_this_app(request: Request, next: Next) -> Response {
    let headers = request.headers();
    let text = |name: header::HeaderName| headers.get(name).and_then(|value| value.to_str().ok());
    let host_ok = text(header::HOST).is_some_and(is_loopback_host);
    let origin_ok = text(header::ORIGIN).is_none_or(|origin| {
        origin.strip_prefix("http://").is_some_and(is_loopback_host)
    });
    let site_ok = headers
        .get("sec-fetch-site")
        .and_then(|value| value.to_str().ok())
        .is_none_or(|site| site == "same-origin" || site == "none");
    if host_ok && origin_ok && site_ok {
        next.run(request).await
    } else {
        (StatusCode::FORBIDDEN, Json(json!({ "error": "Only Better Contacts can browse files." }))).into_response()
    }
}

/// The folders the picker may show: the home folder and wherever drives are mounted.
fn roots() -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = dirs::home_dir().into_iter().collect();
    if cfg!(windows) {
        roots.extend((b'A'..=b'Z').map(|letter| PathBuf::from(format!("{}:\\", letter as char))).filter(|drive| drive.exists()));
    } else if cfg!(target_os = "macos") {
        roots.push("/Volumes".into());
    } else {
        roots.extend(["/media", "/run/media", "/mnt"].map(PathBuf::from));
    }
    roots.into_iter().filter_map(|root| dunce::canonicalize(root).ok()).collect()
}

/// The path, resolved, if it lies inside one of the roots; with the root it lies in.
pub(crate) fn allowed(path: &str) -> Result<(PathBuf, PathBuf), ApiError> {
    let path = Path::new(path);
    if !path.is_absolute() {
        return Err(ApiError::BadRequest("The path must be absolute."));
    }
    let resolved = dunce::canonicalize(path).map_err(|_| ApiError::Failed(StatusCode::NOT_FOUND, "That file or folder no longer exists."))?;
    // The longest matching root, so a drive mounted inside the home folder counts as the drive.
    let root = roots()
        .into_iter()
        .filter(|root| resolved.starts_with(root))
        .max_by_key(|root| root.components().count())
        .ok_or(ApiError::Failed(StatusCode::FORBIDDEN, "Better Contacts can only open files in your home folder and on drives."))?;
    Ok((resolved, root))
}

fn path_text(path: &Path) -> Option<String> {
    path.to_str().map(str::to_string)
}

fn place(name: &str, path: Option<PathBuf>) -> Option<Value> {
    let path = dunce::canonicalize(path?).ok().filter(|path| path.is_dir())?;
    Some(json!({ "name": name, "path": path_text(&path)? }))
}

/// Mounted drives, other than the system drive on Windows.
fn drives() -> Vec<Value> {
    let mut folders = Vec::new();
    if cfg!(windows) {
        folders.extend(roots().into_iter().filter(|root| root.parent().is_none() && !root.starts_with("C:\\")));
    } else {
        let user = std::env::var("USER").unwrap_or_default();
        let parents: Vec<PathBuf> = if cfg!(target_os = "macos") {
            vec!["/Volumes".into()]
        } else {
            vec![Path::new("/media").join(&user), Path::new("/run/media").join(&user), "/mnt".into()]
        };
        for parent in parents {
            let Ok(entries) = fs::read_dir(parent) else { continue };
            // macOS lists the startup disk in /Volumes as a link to /.
            folders.extend(entries.flatten().map(|entry| entry.path()).filter(|path| path.is_dir() && !path.is_symlink()));
        }
    }
    folders
        .into_iter()
        .filter_map(|path| {
            let name = path.file_name().and_then(|name| name.to_str()).map(str::to_string).or_else(|| path_text(&path))?;
            place(&name, Some(path))
        })
        .collect()
}

pub async fn places() -> ApiResult {
    let standard = [
        ("Home", dirs::home_dir()),
        ("Desktop", dirs::desktop_dir()),
        ("Documents", dirs::document_dir()),
        ("Downloads", dirs::download_dir()),
        ("Pictures", dirs::picture_dir()),
    ];
    let places: Vec<Value> = standard.into_iter().filter_map(|(name, path)| place(name, path)).collect();
    let downloads = places.iter().find(|place| place["name"] == "Downloads").or(places.first()).map(|place| place["path"].clone());
    Ok(no_store(json!({ "places": places, "drives": drives(), "start": downloads })))
}

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Kind {
    Folder,
    Pdf,
    Image,
}

pub(crate) fn file_kind(path: &Path) -> Option<Kind> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    match extension.as_str() {
        "pdf" => Some(Kind::Pdf),
        "jpg" | "jpeg" | "png" | "webp" => Some(Kind::Image),
        _ => None,
    }
}

fn is_hidden(name: &str, metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const HIDDEN: u32 = 0x2;
        const SYSTEM: u32 = 0x4;
        if metadata.file_attributes() & (HIDDEN | SYSTEM) != 0 {
            return true;
        }
    }
    let _ = metadata;
    name.starts_with('.')
}

#[derive(Deserialize)]
pub struct PathQuery {
    path: String,
}

fn list_folder(folder: &Path, root: &Path) -> Result<Value, ApiError> {
    let entries = fs::read_dir(folder).map_err(|_| ApiError::Failed(StatusCode::FORBIDDEN, "Better Contacts cannot open that folder."))?;
    let mut items: Vec<(Kind, String, String, u64, u64)> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            // Follows links, so a link to a folder opens like a folder.
            let metadata = fs::metadata(entry.path()).ok()?;
            if is_hidden(&name, &metadata) {
                return None;
            }
            let kind = if metadata.is_dir() { Kind::Folder } else { file_kind(&entry.path())? };
            let modified = metadata.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64;
            let size = if kind == Kind::Folder { 0 } else { metadata.len() };
            Some((kind, name, path_text(&entry.path())?, modified, size))
        })
        .collect();
    let truncated = items.len() > MAX_ENTRIES;
    if truncated {
        items.sort_unstable_by_key(|item| Reverse(item.3));
        items.truncate(MAX_ENTRIES);
    }
    let entries: Vec<Value> = items
        .into_iter()
        .map(|(kind, name, path, modified, size)| {
            let kind = match kind {
                Kind::Folder => "folder",
                Kind::Pdf => "pdf",
                Kind::Image => "image",
            };
            json!({ "kind": kind, "name": name, "path": path, "modified": modified, "size": size })
        })
        .collect();
    // The folders from the root down to this one, for the path bar.
    let mut crumbs: Vec<Value> = folder
        .ancestors()
        .take_while(|ancestor| ancestor.starts_with(root))
        .filter_map(|ancestor| {
            let name = ancestor.file_name().and_then(|name| name.to_str()).map(str::to_string).or_else(|| path_text(ancestor))?;
            Some(json!({ "name": name, "path": path_text(ancestor)? }))
        })
        .collect();
    crumbs.reverse();
    Ok(json!({ "path": path_text(folder), "crumbs": crumbs, "entries": entries, "truncated": truncated }))
}

pub async fn list(Query(query): Query<PathQuery>) -> ApiResult {
    let (folder, root) = allowed(&query.path)?;
    if !folder.is_dir() {
        return Err(ApiError::BadRequest("That is not a folder."));
    }
    let listing = tokio::task::spawn_blocking(move || list_folder(&folder, &root))
        .await
        .map_err(|error| ApiError::Internal(error.to_string()))??;
    Ok(no_store(listing))
}

/// A PDF or image file's bytes, for its thumbnail and for reading the card.
pub async fn content(Query(query): Query<PathQuery>) -> ApiResult {
    let (path, _) = allowed(&query.path)?;
    let kind = file_kind(&path).ok_or(ApiError::BadRequest("Only PDFs and JPEG, PNG, or WebP images can be opened."))?;
    let bytes = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, ApiError> {
        let metadata = fs::metadata(&path).map_err(|_| ApiError::Failed(StatusCode::NOT_FOUND, "That file no longer exists."))?;
        if !metadata.is_file() {
            return Err(ApiError::BadRequest("That is not a file."));
        }
        if metadata.len() > MAX_FILE_BYTES {
            return Err(ApiError::BadRequest("That file is too large to be a card scan."));
        }
        fs::read(&path).map_err(|_| ApiError::Failed(StatusCode::FORBIDDEN, "Better Contacts cannot read that file."))
    })
    .await
    .map_err(|error| ApiError::Internal(error.to_string()))??;
    // Trusts the file's first bytes, not its name.
    let content_type = match kind {
        Kind::Pdf if bytes.starts_with(b"%PDF-") => "application/pdf",
        Kind::Image => image_type(&bytes).map(|(content_type, _)| content_type).ok_or(ApiError::BadRequest("That file is not a JPEG, PNG, or WebP image."))?,
        _ => return Err(ApiError::BadRequest("That file is not a PDF.")),
    };
    Ok(([(header::CONTENT_TYPE, content_type), (header::CACHE_CONTROL, "no-store")], bytes).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_loopback_hosts() {
        assert!(is_loopback_host("localhost:5173"));
        assert!(is_loopback_host("127.0.0.1:3001"));
        assert!(is_loopback_host("localhost"));
        assert!(is_loopback_host("[::1]:3001"));
        assert!(!is_loopback_host("evil.example:3001"));
        assert!(!is_loopback_host("localhost.evil.example"));
    }

    #[test]
    fn lists_only_folders_pdfs_and_images() {
        let folder = std::env::temp_dir().join(format!("better-contacts-files-test-{}", std::process::id()));
        fs::create_dir_all(folder.join("Scans")).unwrap();
        for name in ["card.PDF", "photo.jpg", "notes.txt", ".hidden.pdf"] {
            fs::write(folder.join(name), b"x").unwrap();
        }
        let folder = dunce::canonicalize(&folder).unwrap();
        let listing = list_folder(&folder, folder.parent().unwrap()).unwrap();
        let mut names: Vec<&str> = listing["entries"].as_array().unwrap().iter().map(|entry| entry["name"].as_str().unwrap()).collect();
        names.sort_unstable();
        assert_eq!(names, ["Scans", "card.PDF", "photo.jpg"]);
        assert_eq!(listing["crumbs"].as_array().unwrap().len(), 2);
        fs::remove_dir_all(&folder).unwrap();
    }
}
