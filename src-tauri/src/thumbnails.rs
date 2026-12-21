//! `GET /api/files/thumbnail`: the operating system's own thumbnail of a PDF or image, for the file picker.
//!
//! Drawing thumbnails in the page meant downloading whole PDFs and full-size photos, which is slow. The thumbnails the
//! system's file manager shows are usually already made, so they are used instead:
//!
//! - Linux and other freedesktop systems: the shared thumbnail cache (`~/.cache/thumbnails`) that Nemo, Nautilus and
//!   Dolphin fill. A missing thumbnail is made with the system's thumbnailer for the file type, the same program the
//!   file manager runs, and saved in the shared cache, as the Thumbnail Managing Standard describes.
//! - macOS: Quick Look, through `qlmanage`. Its thumbnails are kept in the app's cache folder.
//! - Windows: the Shell's thumbnail cache, the one File Explorer uses.
//!
//! When the system has no thumbnail, the route answers 404 and the picker draws one itself.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::UNIX_EPOCH;

use axum::extract::Query;
use axum::http::{header, StatusCode};
use axum::response::IntoResponse;
use serde::Deserialize;
use tokio::sync::Semaphore;

use crate::files::{allowed, file_kind, Kind};
use crate::server::{ApiError, ApiResult};

/// Thumbnails are asked for at this many pixels on the long edge: twice the picker's tiles, for sharp screens.
const SIZE: u32 = 512;
/// Thumbnailers run at once. The page asks for a whole folder's thumbnails together.
static RUNNING: LazyLock<Semaphore> = LazyLock::new(|| Semaphore::new(4));
/// Files the system could not make a thumbnail of, by path and modification time, so they are not tried again.
static FAILED: LazyLock<Mutex<HashSet<(PathBuf, u64)>>> = LazyLock::new(Default::default);

#[derive(Deserialize)]
pub struct ThumbnailQuery {
    path: String,
}

pub async fn thumbnail(Query(query): Query<ThumbnailQuery>) -> ApiResult {
    let (path, _) = allowed(&query.path)?;
    let kind = file_kind(&path).ok_or(ApiError::BadRequest("Only PDFs and images have thumbnails."))?;
    let modified = fs::metadata(&path)
        .ok()
        .filter(|metadata| metadata.is_file())
        .and_then(|metadata| metadata.modified().ok()?.duration_since(UNIX_EPOCH).ok())
        .map(|time| time.as_secs())
        .ok_or(ApiError::Failed(StatusCode::NOT_FOUND, "That file no longer exists."))?;
    let key = (path.clone(), modified);
    if FAILED.lock().is_ok_and(|failed| failed.contains(&key)) {
        return Err(ApiError::Failed(StatusCode::NOT_FOUND, "The system has no thumbnail of this file."));
    }
    let _turn = RUNNING.acquire().await.map_err(|error| ApiError::Internal(error.to_string()))?;
    let found = tokio::task::spawn_blocking(move || system_thumbnail(&path, kind, modified))
        .await
        .map_err(|error| ApiError::Internal(error.to_string()))?;
    let Some(bytes) = found else {
        if let Ok(mut failed) = FAILED.lock() {
            failed.insert(key);
        }
        return Err(ApiError::Failed(StatusCode::NOT_FOUND, "The system has no thumbnail of this file."));
    };
    let content_type = if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) { "image/jpeg" } else { "image/png" };
    // The page asks again with the file's modification time in the address when the file changes.
    Ok(([(header::CONTENT_TYPE, content_type), (header::CACHE_CONTROL, "private, max-age=86400")], bytes).into_response())
}

fn mime_type(kind: Kind, path: &Path) -> &'static str {
    let extension = path.extension().and_then(|extension| extension.to_str()).unwrap_or_default().to_ascii_lowercase();
    match (kind, extension.as_str()) {
        (Kind::Pdf, _) => "application/pdf",
        (_, "png") => "image/png",
        (_, "webp") => "image/webp",
        _ => "image/jpeg",
    }
}

/// A unique temporary file name in the system's temporary folder.
#[cfg_attr(windows, allow(dead_code))]
fn temporary_path(extension: &str) -> PathBuf {
    std::env::temp_dir().join(format!("better-contacts-thumbnail-{}-{:016x}.{extension}", std::process::id(), rand::random::<u64>()))
}

/// Runs a program, giving up after a time limit so a stuck thumbnailer cannot hold a turn forever.
#[cfg_attr(windows, allow(dead_code))]
fn run(program: &str, arguments: &[String]) -> bool {
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};
    let Ok(mut child) = Command::new(program).args(arguments).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()
    else {
        return false;
    };
    let deadline = Instant::now() + Duration::from_secs(20);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(25)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return false;
            }
        }
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
fn system_thumbnail(path: &Path, kind: Kind, modified: u64) -> Option<Vec<u8>> {
    freedesktop::thumbnail(path, mime_type(kind, path), modified)
}

#[cfg(target_os = "macos")]
fn system_thumbnail(path: &Path, kind: Kind, modified: u64) -> Option<Vec<u8>> {
    let _ = kind;
    quick_look::thumbnail(path, modified)
}

/// The Shell's icon for a folder, for [`crate::folder_icons`].
#[cfg(windows)]
pub(crate) fn shell_icon(path: &Path, size: u32) -> Option<Vec<u8>> {
    shell::icon(path, size)
}

#[cfg(windows)]
fn system_thumbnail(path: &Path, kind: Kind, modified: u64) -> Option<Vec<u8>> {
    let _ = (kind, modified);
    shell::thumbnail(path)
}

/// The Thumbnail Managing Standard: https://specifications.freedesktop.org/thumbnail-spec/latest/
#[cfg(all(unix, not(target_os = "macos")))]
mod freedesktop {
    use std::fs;
    use std::path::{Path, PathBuf};

    use md5::{Digest, Md5};

    use super::{png, run, temporary_path, SIZE};

    /// The cache folders, largest that is still sharp first. `x-large` holds 512-pixel thumbnails.
    const FOLDERS: &[&str] = &["x-large", "large", "xx-large", "normal"];
    const OWN_FOLDER: &str = "x-large";

    /// The file's URI as GLib writes it, which is what the cache's file names are made from.
    pub(super) fn file_uri(path: &Path) -> String {
        use std::os::unix::ffi::OsStrExt;
        let mut uri = String::from("file://");
        for &byte in path.as_os_str().as_bytes() {
            if byte.is_ascii_alphanumeric() || b"-_.!~*'()/:@&=+$,".contains(&byte) {
                uri.push(byte as char);
            } else {
                uri.push_str(&format!("%{byte:02X}"));
            }
        }
        uri
    }

    fn cache_folder() -> Option<PathBuf> {
        Some(dirs::cache_dir()?.join("thumbnails"))
    }

    pub fn thumbnail(path: &Path, mime_type: &str, modified: u64) -> Option<Vec<u8>> {
        let uri = file_uri(path);
        let name = format!("{:x}.png", Md5::digest(uri.as_bytes()));
        let cache = cache_folder()?;
        // A thumbnail is current only if it records the file's modification time.
        for folder in FOLDERS {
            if let Ok(bytes) = fs::read(cache.join(folder).join(&name)) {
                if png::text(&bytes, "Thumb::MTime").and_then(|time| time.parse::<u64>().ok()) == Some(modified) {
                    return Some(bytes);
                }
            }
        }
        let bytes = make(path, &uri, mime_type)?;
        if bytes.starts_with(png::SIGNATURE) {
            let modified = modified.to_string();
            let marked = png::with_text(&bytes, &[("Thumb::URI", &uri), ("Thumb::MTime", &modified), ("Software", "Better Contacts")]);
            if let Some(marked) = marked {
                // Shared with the file manager; failing to save only means making it again next time.
                let _ = crate::storage::write_private(&cache.join(OWN_FOLDER).join(&name), &marked);
                return Some(marked);
            }
        }
        Some(bytes)
    }

    /// Thumbnailer files from the data folders, user's first.
    fn thumbnailer_files() -> Vec<PathBuf> {
        let data_home = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).or_else(|| dirs::home_dir().map(|home| home.join(".local/share")));
        let data_dirs = std::env::var("XDG_DATA_DIRS").ok().filter(|dirs| !dirs.is_empty()).unwrap_or_else(|| "/usr/local/share:/usr/share".into());
        let folders = data_home.into_iter().chain(data_dirs.split(':').map(PathBuf::from));
        let mut files: Vec<PathBuf> = Vec::new();
        for folder in folders {
            let Ok(entries) = fs::read_dir(folder.join("thumbnailers")) else { continue };
            let mut found: Vec<PathBuf> = entries.flatten().map(|entry| entry.path()).filter(|path| path.extension().is_some_and(|extension| extension == "thumbnailer")).collect();
            found.sort();
            files.extend(found);
        }
        files
    }

    /// The `Exec` line of the first thumbnailer that handles the type.
    fn thumbnailer_command(mime_type: &str) -> Option<String> {
        thumbnailer_files().into_iter().find_map(|file| {
            let text = fs::read_to_string(file).ok()?;
            let field = |key: &str| text.lines().find_map(|line| line.strip_prefix(key)?.trim_start().strip_prefix('=').map(str::trim));
            field("MimeType")?.split(';').any(|listed| listed.eq_ignore_ascii_case(mime_type)).then(|| field("Exec").map(str::to_string))?
        })
    }

    /// Fills in a thumbnailer's `%s` (size), `%u` (URI), `%i` (path), `%o` (output) and `%%`.
    pub(super) fn arguments(command: &str, size: u32, uri: &str, input: &str, output: &str) -> Vec<String> {
        command
            .split_whitespace()
            .map(|word| {
                let mut argument = String::new();
                let mut characters = word.chars();
                while let Some(character) = characters.next() {
                    if character != '%' {
                        argument.push(character);
                        continue;
                    }
                    match characters.next() {
                        Some('s') => argument.push_str(&size.to_string()),
                        Some('u') => argument.push_str(uri),
                        Some('i') => argument.push_str(input),
                        Some('o') => argument.push_str(output),
                        Some('%') => argument.push('%'),
                        Some(other) => {
                            argument.push('%');
                            argument.push(other);
                        }
                        None => argument.push('%'),
                    }
                }
                argument
            })
            .collect()
    }

    fn make(path: &Path, uri: &str, mime_type: &str) -> Option<Vec<u8>> {
        let command = thumbnailer_command(mime_type)?;
        let output = temporary_path("png");
        let words = arguments(&command, SIZE, uri, path.to_str()?, output.to_str()?);
        let (program, rest) = words.split_first()?;
        let made = run(program, rest).then(|| fs::read(&output).ok()).flatten();
        let _ = fs::remove_file(&output);
        made.filter(|bytes| !bytes.is_empty())
    }
}

#[cfg(target_os = "macos")]
mod quick_look {
    use std::fs;
    use std::path::Path;

    use sha2::{Digest, Sha256};

    use super::{run, temporary_path, SIZE};

    /// Quick Look's thumbnails, kept in the app's cache folder under the file's path and modification time.
    pub fn thumbnail(path: &Path, modified: u64) -> Option<Vec<u8>> {
        let key = format!("{:x}", Sha256::digest(format!("{}\n{modified}", path.to_str()?).as_bytes()));
        let cached = dirs::cache_dir()?.join("us.findingorder.BetterContacts").join("thumbnails").join(format!("{key}.png"));
        if let Ok(bytes) = fs::read(&cached) {
            return Some(bytes);
        }
        // qlmanage writes "<file name>.png" into the folder it is given.
        let folder = temporary_path("d");
        fs::create_dir_all(&folder).ok()?;
        let arguments = ["-t".into(), "-s".into(), SIZE.to_string(), "-o".into(), folder.to_str()?.into(), path.to_str()?.into()];
        let made = run("qlmanage", &arguments)
            .then(|| fs::read(folder.join(format!("{}.png", path.file_name()?.to_str()?))).ok())
            .flatten();
        let _ = fs::remove_dir_all(&folder);
        let bytes = made.filter(|bytes| !bytes.is_empty())?;
        let _ = crate::storage::write_private(&cached, &bytes);
        Some(bytes)
    }
}

#[cfg(windows)]
mod shell {
    use std::path::Path;

    use windows::core::HSTRING;
    use windows::Win32::Foundation::SIZE as Size;
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits, GetObjectW, BITMAP, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
        DIB_RGB_COLORS, HBITMAP, HGDIOBJ,
    };
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
    use windows::Win32::UI::Shell::{IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF, SIIGBF_BIGGERSIZEOK, SIIGBF_ICONONLY, SIIGBF_THUMBNAILONLY};

    use super::{png, SIZE};

    /// The thumbnail File Explorer shows, from the Shell's cache or its thumbnail handler for the file type. Only a
    /// real thumbnail is accepted, never the file type's icon.
    pub fn thumbnail(path: &Path) -> Option<Vec<u8>> {
        image(path, SIZE, SIIGBF_THUMBNAILONLY | SIIGBF_BIGGERSIZEOK)
    }

    /// The icon File Explorer shows for a file or folder, never a thumbnail of its contents.
    pub fn icon(path: &Path, size: u32) -> Option<Vec<u8>> {
        image(path, size, SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK)
    }

    fn image(path: &Path, size: u32, flags: SIIGBF) -> Option<Vec<u8>> {
        // SAFETY: COM is set up and torn down on this thread around the calls, and the bitmap is freed after use.
        unsafe {
            let initialized = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
            let result = (|| {
                let factory: IShellItemImageFactory = SHCreateItemFromParsingName(&HSTRING::from(path), None).ok()?;
                let size = Size { cx: size as i32, cy: size as i32 };
                let bitmap = factory.GetImage(size, flags).ok()?;
                let encoded = encode(bitmap);
                let _ = DeleteObject(HGDIOBJ(bitmap.0));
                encoded
            })();
            if initialized {
                CoUninitialize();
            }
            result
        }
    }

    /// The bitmap's pixels as a PNG.
    unsafe fn encode(bitmap: HBITMAP) -> Option<Vec<u8>> {
        let mut info = BITMAP::default();
        let read = GetObjectW(HGDIOBJ(bitmap.0), size_of::<BITMAP>() as i32, Some(&mut info as *mut BITMAP as *mut _));
        if read == 0 || info.bmWidth <= 0 || info.bmHeight == 0 {
            return None;
        }
        let (width, height) = (info.bmWidth as u32, info.bmHeight.unsigned_abs());
        let mut header = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width as i32,
                // Negative: rows from the top down.
                biHeight: -(height as i32),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut pixels = vec![0u8; width as usize * height as usize * 4];
        let context = CreateCompatibleDC(None);
        let lines = GetDIBits(context, bitmap, 0, height, Some(pixels.as_mut_ptr() as *mut _), &mut header, DIB_RGB_COLORS);
        let _ = DeleteDC(context);
        if lines == 0 {
            return None;
        }
        // Windows gives blue, green, red and alpha, with the colors already multiplied by alpha.
        let has_alpha = pixels.as_chunks::<4>().0.iter().any(|pixel| pixel[3] != 0);
        for pixel in pixels.as_chunks_mut::<4>().0 {
            let alpha = if has_alpha { pixel[3] } else { 255 };
            let unmultiply = |value: u8| if alpha == 0 { 0 } else { ((value as u32 * 255 + alpha as u32 / 2) / alpha as u32).min(255) as u8 };
            let (blue, green, red) = (pixel[0], pixel[1], pixel[2]);
            *pixel = [unmultiply(red), unmultiply(green), unmultiply(blue), alpha];
        }
        Some(png::encode_rgba(width, height, &pixels))
    }
}

/// Just enough PNG for the thumbnail cache's text fields and for encoding Windows bitmaps.
#[cfg_attr(not(windows), allow(dead_code))]
mod png {
    pub const SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";

    pub fn crc32(bytes: &[u8]) -> u32 {
        let mut crc = !0u32;
        for &byte in bytes {
            crc ^= byte as u32;
            for _ in 0..8 {
                crc = if crc & 1 != 0 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
            }
        }
        !crc
    }

    fn chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
        let mut chunk = Vec::with_capacity(data.len() + 12);
        chunk.extend_from_slice(&(data.len() as u32).to_be_bytes());
        chunk.extend_from_slice(kind);
        chunk.extend_from_slice(data);
        chunk.extend_from_slice(&crc32(&chunk[4..]).to_be_bytes());
        chunk
    }

    /// Each chunk's type and data, or None if the file is not a well-formed PNG.
    fn chunks(bytes: &[u8]) -> Option<Vec<([u8; 4], &[u8])>> {
        let mut rest = bytes.strip_prefix(SIGNATURE)?;
        let mut chunks = Vec::new();
        while !rest.is_empty() {
            let length = u32::from_be_bytes(rest.get(..4)?.try_into().ok()?) as usize;
            let kind: [u8; 4] = rest.get(4..8)?.try_into().ok()?;
            chunks.push((kind, rest.get(8..8 + length)?));
            rest = rest.get(12 + length..)?;
        }
        Some(chunks)
    }

    /// The value of a `tEXt` field.
    pub fn text(bytes: &[u8], key: &str) -> Option<String> {
        chunks(bytes)?.into_iter().find_map(|(kind, data)| {
            let value = data.strip_prefix(key.as_bytes())?.strip_prefix(b"\0")?;
            (&kind == b"tEXt").then(|| String::from_utf8_lossy(value).into_owned())
        })
    }

    /// The image with `tEXt` fields added after its header, replacing any with the same keys.
    pub fn with_text(bytes: &[u8], fields: &[(&str, &str)]) -> Option<Vec<u8>> {
        let chunks = chunks(bytes)?;
        let (first, rest) = chunks.split_first()?;
        if &first.0 != b"IHDR" {
            return None;
        }
        let mut output = SIGNATURE.to_vec();
        output.extend(chunk(&first.0, first.1));
        for (key, value) in fields {
            output.extend(chunk(b"tEXt", &[key.as_bytes(), b"\0", value.as_bytes()].concat()));
        }
        for (kind, data) in rest {
            let replaced = kind == b"tEXt" && fields.iter().any(|(key, _)| data.starts_with(key.as_bytes()) && data.get(key.len()) == Some(&0));
            if !replaced {
                output.extend(chunk(kind, data));
            }
        }
        Some(output)
    }

    /// An uncompressed PNG: larger than a compressed one, but it needs no compression library and is only sent
    /// to the page on this computer.
    pub fn encode_rgba(width: u32, height: u32, pixels: &[u8]) -> Vec<u8> {
        let mut raw = Vec::with_capacity(pixels.len() + height as usize);
        for row in pixels.chunks_exact(width as usize * 4) {
            raw.push(0); // No filter.
            raw.extend_from_slice(row);
        }
        // A zlib stream of stored deflate blocks.
        let mut zlib = vec![0x78, 0x01];
        let blocks: Vec<&[u8]> = if raw.is_empty() { vec![&[]] } else { raw.chunks(65_535).collect() };
        for (index, block) in blocks.iter().enumerate() {
            zlib.push(u8::from(index == blocks.len() - 1));
            let length = block.len() as u16;
            zlib.extend_from_slice(&length.to_le_bytes());
            zlib.extend_from_slice(&(!length).to_le_bytes());
            zlib.extend_from_slice(block);
        }
        let (mut a, mut b) = (1u32, 0u32);
        for &byte in &raw {
            a = (a + byte as u32) % 65_521;
            b = (b + a) % 65_521;
        }
        zlib.extend_from_slice(&((b << 16) | a).to_be_bytes());

        let mut header = Vec::with_capacity(13);
        header.extend_from_slice(&width.to_be_bytes());
        header.extend_from_slice(&height.to_be_bytes());
        header.extend_from_slice(&[8, 6, 0, 0, 0]); // 8 bits per channel, RGBA.
        let mut output = SIGNATURE.to_vec();
        output.extend(chunk(b"IHDR", &header));
        output.extend(chunk(b"IDAT", &zlib));
        output.extend(chunk(b"IEND", &[]));
        output
    }
}

#[cfg(test)]
mod tests {
    use super::png;

    #[test]
    fn png_checksums_match_the_standard() {
        // Every PNG ends with this IEND chunk checksum.
        assert_eq!(png::crc32(b"IEND"), 0xAE42_6082);
    }

    #[test]
    fn png_text_fields_round_trip() {
        let image = png::encode_rgba(2, 1, &[255, 0, 0, 255, 0, 0, 255, 128]);
        assert!(png::text(&image, "Thumb::MTime").is_none());
        let marked = png::with_text(&image, &[("Thumb::MTime", "1700000000")]).unwrap();
        assert_eq!(png::text(&marked, "Thumb::MTime").as_deref(), Some("1700000000"));
        let remarked = png::with_text(&marked, &[("Thumb::MTime", "1800000000")]).unwrap();
        assert_eq!(png::text(&remarked, "Thumb::MTime").as_deref(), Some("1800000000"));
        assert_eq!(remarked.len(), marked.len());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    #[test]
    fn file_uris_match_glib() {
        use std::path::Path;
        assert_eq!(super::freedesktop::file_uri(Path::new("/home/a/My Card #1.pdf")), "file:///home/a/My%20Card%20%231.pdf");
        assert_eq!(super::freedesktop::file_uri(Path::new("/home/a/Café.png")), "file:///home/a/Caf%C3%A9.png");
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    #[test]
    fn thumbnailer_arguments_are_filled_in() {
        let words = super::freedesktop::arguments("xreader-thumbnailer -s %s %u %o 100%%", 512, "file:///a%20b.pdf", "/a b.pdf", "/tmp/o.png");
        assert_eq!(words, ["xreader-thumbnailer", "-s", "512", "file:///a%20b.pdf", "/tmp/o.png", "100%"]);
    }
}
