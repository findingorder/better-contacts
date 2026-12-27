//! `/api/contacts/{id}/website-icon`: the icon of a contact's website (its favicon), shown beside the website when the
//! contact's details are read. It is fetched when the website is saved and kept as a file in the app's own OneDrive
//! folder (`Apps/Better Contacts/Website icons`), beside the card scans; an open extension on the contact records the
//! file and the website it came from.
//!
//! Sites that turn automated requests away (with a bot check such as Cloudflare's) give no icon; for them, and any
//! other site whose icon cannot be had, the icon is asked of Google's favicon service, then DuckDuckGo's, which send
//! the site's address there.
//!
//! The file is kept exactly as it is served. Only when the user chooses to use it as the contact's image is an
//! icon smaller than 128 × 128 pixels redrawn by the AI agent as an SVG drawing, faithful to the icon but with smooth
//! edges in place of its jagged pixels, and rendered at 128 × 128. Without an AI agent, or if its drawing cannot be
//! used, the icon is enlarged smoothly instead.

use axum::extract::{Path, State};
use axum::http::{header, Method, StatusCode};
use axum::response::IntoResponse;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use crate::company_logos::{ask, attribute_value, fetch, is_public_name, is_safe_svg, Ask, Limit, Picture, MAX_PAGE_BYTES};
use crate::contacts::{contact_path, extension_path, save_extension};
use crate::graph::Graph;
use crate::server::{no_store, ApiError, ApiResult, AppState};

pub(crate) const ICON_EXTENSION: &str = "com.bettercontacts.websiteIcon";
const ICONS_FOLDER: &str = "Website%20icons";
/// Icons are small; a larger file is not one.
const MAX_ICON_BYTES: usize = 500_000;
/// Icon addresses tried, at most, before giving up.
const MAX_TRIES: usize = 5;
/// The size an icon is shown at, in device pixels: icons this big or a little bigger are preferred.
const WANTED_PIXELS: u32 = 32;
/// Icons smaller than this on either side are enlarged to it, square, so they can serve as a contact's image.
const KEPT_PIXELS: u32 = 128;
/// The size the icon is shown to the AI agent at, its pixels enlarged as blocks so each one can be seen.
const SHOWN_PIXELS: u32 = 256;

const REDRAW_INSTRUCTIONS: &str = "You redraw small website icons (favicons) as clean vector art for a contacts app, so \
they can be shown at 128 pixels without jagged, pixelated edges. The image shows the icon enlarged with its pixels as \
visible blocks. Redraw it faithfully as SVG: the same shapes, proportions, layout and colors, but with smooth curves and \
clean straight edges where the pixels only approximate them, and with stray or blended edge pixels cleaned up. Do not \
add, remove, restyle or modernize anything, and keep sharp corners where the icon has them. Draw any letters as paths \
(outlines), never as text elements. Use a square viewBox, such as 0 0 128 128, with the icon placed and sized in it as \
in the image, and leave transparent parts transparent: no background unless the icon has one. Use only shapes, paths \
and gradients, with no scripts, styles, external images, links or fonts. Reply with only JSON: \
{\"svg\": \"<svg ...>...</svg>\"}, or {\"svg\": \"\"} if the image is not an icon you can redraw.";

/// `POST /api/contacts/{id}/website-icon`: fetches the icon of the contact's website, as saved in Outlook, and keeps
/// it, replacing any kept before. With no website, or none whose icon can be found, the kept icon is removed.
/// Answers `{"icon": true}` when the contact now has one.
pub async fn refresh(State(state): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let graph = &state.graph;
    let contact = graph.get(&format!("{}?$select=businessHomePage", contact_path(&id)?)).await
        .map_err(|error| error.graph_as("Could not load the contact's website."))?;
    let record = icon_record(graph, &id).await?;
    let old_file = record.as_ref().and_then(|record| record["file"].as_str()).filter(|file| !file.is_empty()).map(str::to_string);
    let site = contact["businessHomePage"].as_str().and_then(site_address);
    let found = match &site {
        Some(site) => site_icon(site).await,
        None => None,
    };
    let Some((bytes, content_type, extension)) = found else {
        if record.is_some() {
            save_record(graph, &id, None, None).await?;
        }
        if let Some(old) = old_file {
            delete_file(graph, &old).await;
        }
        return Ok(no_store(json!({ "icon": false })));
    };
    let file = icon_file_name(&id, extension);
    graph.put_bytes(&format!("{}/content", icon_path(&file)), content_type, bytes).await
        .map_err(|error| error.graph_as("Could not keep the website's icon in OneDrive."))?;
    save_record(graph, &id, Some(&file), site.as_ref().map(url::Url::as_str)).await?;
    if let Some(old) = old_file.filter(|old| *old != file) {
        delete_file(graph, &old).await;
    }
    Ok(no_store(json!({ "icon": true })))
}

/// `GET /api/contacts/{id}/website-icon`: the kept icon, or 404.
pub async fn icon(State(state): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let record = icon_record(&state.graph, &id).await?;
    let file = record.as_ref().and_then(|record| record["file"].as_str()).filter(|file| !file.is_empty())
        .ok_or(ApiError::Failed(StatusCode::NOT_FOUND, "No icon is kept for this contact's website."))?;
    let bytes = state.graph.get_bytes(&format!("{}/content", icon_path(file))).await
        .map_err(|error| error.graph_as("Could not load the website's icon from OneDrive."))?;
    let content_type = icon_type(&bytes).map_or("application/octet-stream", |(content_type, _)| content_type);
    // The page asks again, with a new address, after the icon changes.
    Ok(([(header::CONTENT_TYPE, content_type), (header::CACHE_CONTROL, "private, max-age=3600")], bytes).into_response())
}

/// `POST /api/contacts/{id}/website-icon/image`: the kept icon made ready to use as the contact's image. One smaller
/// than 128 × 128 is redrawn by the AI agent and rendered at that size (or, failing that, enlarged), as a PNG; a
/// larger one is sent as it is. A POST, since it may cost a request to the AI agent.
pub async fn as_image(State(state): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let record = icon_record(&state.graph, &id).await?;
    let file = record.as_ref().and_then(|record| record["file"].as_str()).filter(|file| !file.is_empty())
        .ok_or(ApiError::Failed(StatusCode::NOT_FOUND, "No icon is kept for this contact's website."))?;
    let bytes = state.graph.get_bytes(&format!("{}/content", icon_path(file))).await
        .map_err(|error| error.graph_as("Could not load the website's icon from OneDrive."))?;
    let (bytes, content_type) = match improved(&state, &bytes).await {
        Some(png) => (png, "image/png"),
        None => {
            let content_type = icon_type(&bytes).map_or("application/octet-stream", |(content_type, _)| content_type);
            (bytes, content_type)
        }
    };
    Ok(([(header::CONTENT_TYPE, content_type), (header::CACHE_CONTROL, "no-store")], bytes).into_response())
}

/// Deletes the icon kept for a contact, as the contact itself is deleted.
pub async fn delete_icon(graph: &Graph, id: &str) {
    if let Ok(Some(record)) = icon_record(graph, id).await {
        if let Some(file) = record["file"].as_str().filter(|file| !file.is_empty()) {
            delete_file(graph, file).await;
        }
    }
}

async fn icon_record(graph: &Graph, id: &str) -> Result<Option<Value>, ApiError> {
    match graph.get(&extension_path(id, ICON_EXTENSION)?).await {
        Ok(record) => Ok(Some(record)),
        Err(error) if error.is_graph_status(StatusCode::NOT_FOUND) => Ok(None),
        Err(error) => Err(error.graph_as("Could not look up the website's icon.")),
    }
}

async fn save_record(graph: &Graph, id: &str, file: Option<&str>, site: Option<&str>) -> Result<(), ApiError> {
    let mut fields = Map::new();
    fields.insert("file".into(), json!(file.unwrap_or_default()));
    fields.insert("site".into(), json!(site.unwrap_or_default()));
    save_extension(graph, id, ICON_EXTENSION, fields).await.map_err(|error| error.graph_as("Could not record the website's icon."))
}

/// The file name of a contact's icon: from a hash of its ID, which has characters file names may not.
fn icon_file_name(id: &str, extension: &str) -> String {
    format!("{}.{extension}", &crate::contact_photos::hex(&Sha256::digest(id.as_bytes()))[..32])
}

fn icon_path(file: &str) -> String {
    format!("/me/drive/special/approot:/{ICONS_FOLDER}/{}:", urlencoding::encode(file))
}

async fn delete_file(graph: &Graph, file: &str) {
    match graph.send(Method::DELETE, &icon_path(file), None).await {
        Ok(_) => {}
        Err(error) if error.is_graph_status(StatusCode::NOT_FOUND) => {}
        Err(error) => eprintln!("Could not delete a website's icon: {error:?}"),
    }
}

/// The home page of the website as typed in the contact, such as "contoso.com" or "https://www.contoso.com/about":
/// always https, on a public site.
fn site_address(typed: &str) -> Option<url::Url> {
    let typed = typed.trim();
    if typed.is_empty() {
        return None;
    }
    let with_scheme = if typed.contains("://") { typed.to_string() } else { format!("https://{typed}") };
    let mut url = url::Url::parse(&with_scheme).ok()?;
    if !matches!(url.scheme(), "http" | "https") || !url.host_str().is_some_and(is_public_name) {
        return None;
    }
    url.set_scheme("https").ok()?;
    url.set_path("/");
    url.set_query(None);
    url.set_fragment(None);
    Some(url)
}

/// The site's icon: the ones its home page links to, the smallest that is at least the size shown first, then the
/// conventional `/favicon.ico`. Its bytes, media type, and file extension.
async fn site_icon(home: &url::Url) -> Option<(Vec<u8>, &'static str, &'static str)> {
    let (page, base) = match fetch(home, Limit::PageHead(MAX_PAGE_BYTES)).await {
        Ok(Some((bytes, final_url))) => (String::from_utf8_lossy(&bytes).into_owned(), final_url),
        _ => (String::new(), home.clone()),
    };
    let mut candidates = favicon_links(&page, &base);
    if let Ok(conventional) = base.join("/favicon.ico") {
        if !candidates.contains(&conventional) {
            candidates.push(conventional);
        }
    }
    for candidate in candidates.into_iter().take(MAX_TRIES) {
        if let Some(found) = fetched_icon(&candidate).await {
            return Some(found);
        }
    }
    // The favicon services, in turn. Each answers 404 when it has no icon for the site, rather than a stand-in.
    for service in favicon_services(home) {
        if let Some(found) = fetched_icon(&service).await {
            return Some(found);
        }
    }
    None
}

async fn fetched_icon(address: &url::Url) -> Option<(Vec<u8>, &'static str, &'static str)> {
    let (bytes, _) = fetch(address, Limit::Refuse(MAX_ICON_BYTES)).await.ok()??;
    let (content_type, extension) = icon_type(&bytes)?;
    Some((bytes, content_type, extension))
}

/// Google's favicon service, then DuckDuckGo's: each asked for the site's host name, then for its main domain, which
/// the services more often know (ubs.com for advisors.ubs.com).
fn favicon_services(home: &url::Url) -> Vec<url::Url> {
    let Some(host) = home.host_str() else { return Vec::new() };
    let mut names = vec![host.to_string()];
    if let Some(main) = main_domain(host).filter(|main| main != host) {
        names.push(main);
    }
    let google = names.iter().map(|name| format!("https://www.google.com/s2/favicons?domain={}&sz=128", urlencoding::encode(name)));
    let duckduckgo = names.iter().map(|name| format!("https://icons.duckduckgo.com/ip3/{}.ico", urlencoding::encode(name)));
    google.chain(duckduckgo).filter_map(|address| url::Url::parse(&address).ok()).collect()
}

/// A host name's main domain: its last two labels, or three where the second-to-last is a common second level under
/// a country, as in contoso.co.uk.
fn main_domain(host: &str) -> Option<String> {
    let labels: Vec<&str> = host.trim_end_matches('.').split('.').collect();
    if labels.len() < 2 {
        return None;
    }
    let second_level = ["co", "com", "org", "net", "ac", "gov", "edu", "ne", "or"];
    let keep = if labels.len() >= 3 && labels[labels.len() - 1].len() == 2 && second_level.contains(&labels[labels.len() - 2]) { 3 } else { 2 };
    Some(labels[labels.len().saturating_sub(keep)..].join("."))
}

/// The icons a page links to (`rel="icon"`, `"shortcut icon"`, `"apple-touch-icon"`), best first for showing small:
/// those at least `WANTED_PIXELS` by size, smallest first; then those of no stated size; then smaller ones, largest
/// first; Apple touch icons, made to be shown large, last. SVG icons are left out.
fn favicon_links(page: &str, base: &url::Url) -> Vec<url::Url> {
    let lower = page.to_ascii_lowercase();
    let mut found: Vec<((u8, u32), url::Url)> = Vec::new();
    let mut rest = 0;
    while let Some(start) = lower[rest..].find("<link") {
        let start = rest + start;
        let Some(end) = lower[start..].find('>') else { break };
        let tag = &page[start..start + end];
        rest = start + end;
        let rel = attribute_value(tag, "rel").unwrap_or_default().to_ascii_lowercase();
        let Some(href) = attribute_value(tag, "href") else { continue };
        let kind = attribute_value(tag, "type").unwrap_or_default().to_ascii_lowercase();
        let path = href.split(['?', '#']).next().unwrap_or_default().to_ascii_lowercase();
        let touch = rel.split_whitespace().any(|word| word.starts_with("apple-touch-icon"));
        if !(touch || rel.split_whitespace().any(|word| word == "icon")) || kind.contains("svg") || path.ends_with(".svg") {
            continue;
        }
        let size = attribute_value(tag, "sizes")
            .and_then(|sizes| sizes.split_whitespace().filter_map(|size| size.split(['x', 'X']).next()?.parse::<u32>().ok()).max());
        let rank = match (touch, size) {
            (true, _) => (3, 0),
            (false, Some(size)) if size >= WANTED_PIXELS => (0, size),
            (false, None) => (1, 0),
            (false, Some(size)) => (2, u32::MAX - size),
        };
        if let Ok(url) = base.join(&href) {
            if url.scheme() == "https" && !found.iter().any(|(_, existing)| existing == &url) {
                found.push((rank, url));
            }
        }
    }
    found.sort_by_key(|(rank, _)| *rank);
    found.into_iter().map(|(_, url)| url).collect()
}

/// A small icon made `KEPT_PIXELS` square, as a PNG: redrawn by the AI agent, or else enlarged smoothly. `None` for an
/// icon that is large enough, or that cannot be read.
async fn improved(state: &AppState, bytes: &[u8]) -> Option<Vec<u8>> {
    let icon = image::load_from_memory(bytes).ok()?;
    if icon.width() == 0 || icon.height() == 0 || (icon.width() >= KEPT_PIXELS && icon.height() >= KEPT_PIXELS) {
        return None;
    }
    match redrawn(state, &icon).await {
        Ok(png) => Some(png),
        Err(reason) => {
            eprintln!("The website's icon was enlarged without redrawing: {reason}");
            enlarged(bytes).map(|(png, _, _)| png)
        }
    }
}

/// The icon redrawn by the AI agent as SVG and rendered `KEPT_PIXELS` square, as a PNG.
async fn redrawn(state: &AppState, icon: &image::DynamicImage) -> Result<Vec<u8>, String> {
    let scale = (SHOWN_PIXELS / icon.width().max(icon.height())).max(1);
    let shown = image::imageops::resize(&icon.to_rgba8(), icon.width() * scale, icon.height() * scale, image::imageops::FilterType::Nearest);
    let mut png = std::io::Cursor::new(Vec::new());
    shown.write_to(&mut png, image::ImageFormat::Png).map_err(|error| error.to_string())?;
    let picture = Picture { bytes: png.into_inner(), media_type: "image/png" };
    let question = format!("Redraw this {}×{} pixel icon as SVG.", icon.width(), icon.height());
    let answer = ask(state, &Ask {
        instructions: REDRAW_INSTRUCTIONS, question: &question, pictures: std::slice::from_ref(&picture), searches: 0, fetches: 0, max_tokens: 16000,
    }).await.map_err(|error| error.message())?;
    let svg = svg_in_answer(&answer).ok_or("the AI agent gave no drawing that could be used")?;
    rendered(&svg).ok_or_else(|| "the AI agent's drawing could not be rendered".to_string())
}

/// The drawing in the AI agent's answer, if it is safe to render: nothing in it that could run code or load a file.
fn svg_in_answer(answer: &str) -> Option<String> {
    let (start, end) = (answer.find('{')?, answer.rfind('}')?);
    let parsed: Value = serde_json::from_str(answer.get(start..=end)?).ok()?;
    let svg = parsed["svg"].as_str()?.trim();
    (!svg.is_empty() && is_safe_svg(svg)).then(|| svg.to_string())
}

/// An SVG drawing rendered `KEPT_PIXELS` square, fitted and centered, as a PNG; `None` if it cannot be read or draws
/// nothing.
fn rendered(svg: &str) -> Option<Vec<u8>> {
    use resvg::{tiny_skia, usvg};
    let tree = usvg::Tree::from_str(svg, &usvg::Options::default(), &usvg::Resolvers::default()).ok()?;
    let size = tree.size();
    let side = KEPT_PIXELS as f32;
    let scale = (side / size.width()).min(side / size.height());
    let transform = tiny_skia::Transform::from_scale(scale, scale)
        .post_translate((side - size.width() * scale) / 2.0, (side - size.height() * scale) / 2.0);
    let mut pixmap = tiny_skia::Pixmap::new(KEPT_PIXELS, KEPT_PIXELS)?;
    resvg::render(&tree, transform, &mut pixmap.as_mut());
    if pixmap.pixels().iter().all(|pixel| pixel.alpha() == 0) {
        return None;
    }
    pixmap.encode_png().ok()
}

/// An icon smaller than `KEPT_PIXELS` on either side, enlarged to fit a square of that size, centered on a
/// transparent background, as a PNG. `None` for an icon that is large enough, or that cannot be read.
fn enlarged(bytes: &[u8]) -> Option<(Vec<u8>, &'static str, &'static str)> {
    let icon = image::load_from_memory(bytes).ok()?;
    let (width, height) = (icon.width(), icon.height());
    if width == 0 || height == 0 || (width >= KEPT_PIXELS && height >= KEPT_PIXELS) {
        return None;
    }
    let scale = f64::from(KEPT_PIXELS) / f64::from(width.max(height));
    let fitted_width = ((f64::from(width) * scale).round() as u32).clamp(1, KEPT_PIXELS);
    let fitted_height = ((f64::from(height) * scale).round() as u32).clamp(1, KEPT_PIXELS);
    let fitted = image::imageops::resize(&icon.to_rgba8(), fitted_width, fitted_height, image::imageops::FilterType::Lanczos3);
    let mut square = image::RgbaImage::new(KEPT_PIXELS, KEPT_PIXELS);
    image::imageops::overlay(&mut square, &fitted, i64::from((KEPT_PIXELS - fitted_width) / 2), i64::from((KEPT_PIXELS - fitted_height) / 2));
    let mut png = std::io::Cursor::new(Vec::new());
    square.write_to(&mut png, image::ImageFormat::Png).ok()?;
    Some((png.into_inner(), "image/png", "png"))
}

/// Recognizes an icon from its first bytes: PNG, JPEG, WebP, GIF, or ICO.
fn icon_type(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    if let Some(found) = crate::card_scans::image_type(bytes) {
        Some(found)
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some(("image/gif", "gif"))
    } else if bytes.len() >= 6 && bytes[..4] == [0, 0, 1, 0] && bytes[4..6] != [0, 0] {
        Some(("image/x-icon", "ico"))
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_website_as_typed() {
        assert_eq!(site_address("contoso.com").unwrap().as_str(), "https://contoso.com/");
        assert_eq!(site_address(" http://www.contoso.com/about?x=1 ").unwrap().as_str(), "https://www.contoso.com/");
        assert!(site_address("").is_none());
        assert!(site_address("localhost").is_none());
        assert!(site_address("https://192.168.1.1/").is_none());
        assert!(site_address("ftp://contoso.com").is_none());
    }

    #[test]
    fn orders_icons_for_showing_small() {
        let page = r#"<head>
            <link rel="apple-touch-icon" href="/touch.png">
            <link rel="icon" type="image/png" sizes="16x16" href="/16.png">
            <link rel="icon" type="image/png" sizes="192x192" href="/192.png">
            <link rel="icon" type="image/png" sizes="32x32" href="/32.png">
            <link rel="shortcut icon" href="/favicon.ico">
            <link rel="icon" type="image/svg+xml" href="/icon.svg">
        </head>"#;
        let base = url::Url::parse("https://contoso.com/").unwrap();
        let paths: Vec<String> = favicon_links(page, &base).iter().map(|url| url.path().to_string()).collect();
        assert_eq!(paths, ["/32.png", "/192.png", "/favicon.ico", "/16.png", "/touch.png"]);
    }

    fn encoded(width: u32, height: u32, format: image::ImageFormat) -> Vec<u8> {
        let mut bytes = std::io::Cursor::new(Vec::new());
        image::RgbaImage::from_pixel(width, height, image::Rgba([200, 30, 30, 255])).write_to(&mut bytes, format).unwrap();
        bytes.into_inner()
    }

    #[test]
    fn enlarges_small_icons_to_a_square() {
        let (bytes, content_type, extension) = enlarged(&encoded(16, 16, image::ImageFormat::Ico)).unwrap();
        assert_eq!((content_type, extension), ("image/png", "png"));
        let icon = image::load_from_memory(&bytes).unwrap().to_rgba8();
        assert_eq!(icon.dimensions(), (128, 128));
        assert_eq!(icon.get_pixel(64, 64)[0], 200);

        // A wide icon fills the width, centered with transparent space above and below.
        let wide = image::load_from_memory(&enlarged(&encoded(32, 16, image::ImageFormat::Png)).unwrap().0).unwrap().to_rgba8();
        assert_eq!(wide.dimensions(), (128, 128));
        assert_eq!(wide.get_pixel(64, 5)[3], 0);
        assert_eq!(wide.get_pixel(64, 64)[3], 255);

        assert!(enlarged(&encoded(180, 180, image::ImageFormat::Png)).is_none());
        assert!(enlarged(b"not an image").is_none());
    }

    #[test]
    fn renders_the_agents_drawing() {
        let answer = r##"Here it is: {"svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 64 32\"><circle cx=\"32\" cy=\"16\" r=\"16\" fill=\"#d22\"/></svg>"}"##;
        let svg = svg_in_answer(answer).unwrap();
        let icon = image::load_from_memory(&rendered(&svg).unwrap()).unwrap().to_rgba8();
        assert_eq!(icon.dimensions(), (128, 128));
        // Fitted to the width and centered: the circle fills the middle, with transparent space above it.
        assert_eq!(icon.get_pixel(64, 64).0, [221, 34, 34, 255]);
        assert_eq!(icon.get_pixel(64, 10)[3], 0);
        // Smooth edges: partly covered pixels at the circle's rim.
        assert!(icon.pixels().any(|pixel| (1..255).contains(&pixel[3])));

        assert!(svg_in_answer(r#"{"svg": "<svg viewBox=\"0 0 1 1\" onload=\"x()\"></svg>"}"#).is_none());
        assert!(svg_in_answer(r#"{"svg": ""}"#).is_none());
        assert!(rendered(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>"#).is_none());
    }

    #[test]
    fn asks_google_then_duckduckgo() {
        let services: Vec<String> = favicon_services(&site_address("advisors.example.com/team/").unwrap()).iter().map(url::Url::to_string).collect();
        assert_eq!(services, [
            "https://www.google.com/s2/favicons?domain=advisors.example.com&sz=128",
            "https://www.google.com/s2/favicons?domain=example.com&sz=128",
            "https://icons.duckduckgo.com/ip3/advisors.example.com.ico",
            "https://icons.duckduckgo.com/ip3/example.com.ico",
        ]);
        assert_eq!(favicon_services(&site_address("example.com").unwrap()).len(), 2);
        assert_eq!(main_domain("www.contoso.co.uk").as_deref(), Some("contoso.co.uk"));
        assert_eq!(main_domain("shop.contoso.de").as_deref(), Some("contoso.de"));
    }

    #[test]
    fn recognizes_icon_files() {
        assert_eq!(icon_type(&[0, 0, 1, 0, 1, 0, 16, 16]), Some(("image/x-icon", "ico")));
        assert_eq!(icon_type(b"GIF89a..."), Some(("image/gif", "gif")));
        assert_eq!(icon_type(b"<svg"), None);
    }
}
