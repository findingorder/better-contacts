//! `GET /api/clipboard/image`: the image on the system clipboard, as a PNG, for the avatar menu's Paste Image.
//! `?check=1` only says whether there is one: 204 if so, 404 if not, so the menu can disable Paste Image.
//!
//! The server runs on the user's own computer, so the system clipboard is theirs. Browsers ask permission before a
//! page may read the clipboard, and Firefox cannot be asked whether it holds an image at all, so the server reads it.
//! Only this app's own pages may call it (see `server::only_this_app`).
//!
//! `POST /api/clipboard/image` puts an image (PNG, JPEG, WebP or GIF, as the body) on the system clipboard, for Copy
//! Image on a contact's avatar.

use std::sync::{LazyLock, Mutex};

use axum::body::Bytes;
use axum::extract::Query;
use axum::http::{header, StatusCode};
use axum::response::IntoResponse;
use serde::Deserialize;

use crate::server::{ApiError, ApiResult};

/// The largest clipboard image sent, in pixels: a full-screen capture on a large display is well within it.
const MAX_PIXELS: usize = 60_000_000;
/// The largest image copied: contact images are far smaller.
pub const MAX_COPY_BYTES: usize = 10_000_000;

/// The clipboard images are copied to, kept for as long as the app runs: on Linux, what an app copies is served from
/// the app itself, and would be gone if its clipboard were dropped and no clipboard manager took it over.
static WRITER: LazyLock<Mutex<Option<arboard::Clipboard>>> = LazyLock::new(|| Mutex::new(None));

/// `POST /api/clipboard/image`: puts the image in the body on the system clipboard.
pub async fn copy_image(body: Bytes) -> ApiResult {
    let image = image::load_from_memory(&body).map_err(|_| ApiError::BadRequest("Only images can be copied."))?.to_rgba8();
    let (width, height) = image.dimensions();
    if width == 0 || height == 0 || (width as usize).saturating_mul(height as usize) > MAX_PIXELS {
        return Err(ApiError::BadRequest("The image is too large to copy."));
    }
    let written = tokio::task::spawn_blocking(move || -> Result<(), String> {
        let mut writer = WRITER.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if writer.is_none() {
            *writer = Some(arboard::Clipboard::new().map_err(|error| error.to_string())?);
        }
        let clipboard = writer.as_mut().ok_or("no clipboard")?;
        clipboard.set_image(arboard::ImageData { width: width as usize, height: height as usize, bytes: image.into_raw().into() })
            .map_err(|error| error.to_string())
    }).await.map_err(|_| ApiError::Failed(StatusCode::INTERNAL_SERVER_ERROR, "Could not copy the image."))?;
    written.map_err(|reason| {
        eprintln!("Could not copy an image to the clipboard: {reason}");
        ApiError::Failed(StatusCode::INTERNAL_SERVER_ERROR, "Could not copy the image to the clipboard.")
    })?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

#[derive(Deserialize)]
pub struct ClipboardQuery {
    #[serde(default)]
    check: Option<u8>,
}

pub async fn clipboard_image(Query(query): Query<ClipboardQuery>) -> ApiResult {
    let check = query.check == Some(1);
    let read = tokio::task::spawn_blocking(move || read_image(check)).await
        .map_err(|_| ApiError::Failed(StatusCode::INTERNAL_SERVER_ERROR, "Could not read the clipboard."))?;
    match read {
        Ok(Some(_)) if check => Ok(([(header::CACHE_CONTROL, "no-store")], StatusCode::NO_CONTENT).into_response()),
        Ok(Some(png)) => Ok(([(header::CONTENT_TYPE, "image/png"), (header::CACHE_CONTROL, "no-store")], png).into_response()),
        Ok(None) => Err(ApiError::Failed(StatusCode::NOT_FOUND, "The clipboard has no image.")),
        Err(reason) => {
            eprintln!("Could not read the clipboard: {reason}");
            Err(ApiError::Failed(StatusCode::NOT_FOUND, "Could not read the clipboard."))
        }
    }
}

/// The clipboard's image as a PNG, or with `check` an empty one just to say there is an image; `None` when there is
/// no image on the clipboard.
fn read_image(check: bool) -> Result<Option<Vec<u8>>, String> {
    let mut clipboard = arboard::Clipboard::new().map_err(|error| error.to_string())?;
    let image = match clipboard.get_image() {
        Ok(image) => image,
        Err(arboard::Error::ContentNotAvailable) => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    if image.width == 0 || image.height == 0 || image.width.saturating_mul(image.height) > MAX_PIXELS {
        return Ok(None);
    }
    if check {
        return Ok(Some(Vec::new()));
    }
    let width = u32::try_from(image.width).map_err(|error| error.to_string())?;
    let height = u32::try_from(image.height).map_err(|error| error.to_string())?;
    encode_png(width, height, &image.bytes).map(Some)
}

/// RGBA pixels, 8 bits a channel, as a PNG.
fn encode_png(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    let mut png = Vec::new();
    let mut encoder = png::Encoder::new(&mut png, width, height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    // Sent once over the loopback connection, then re-encoded by the page: speed matters, not size.
    encoder.set_compression(png::Compression::Fastest);
    encoder.set_filter(png::Filter::NoFilter);
    let mut writer = encoder.write_header().map_err(|error| error.to_string())?;
    writer.write_image_data(rgba).map_err(|error| error.to_string())?;
    writer.finish().map_err(|error| error.to_string())?;
    Ok(png)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_pixels_as_a_png() {
        let png = encode_png(2, 1, &[255, 0, 0, 255, 0, 0, 255, 128]).unwrap();
        assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
        assert!(encode_png(2, 2, &[0; 4]).is_err());
    }
}
