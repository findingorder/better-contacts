//! Contact images: the image stored on each Outlook contact, and a lookup that finds one for a contact without, from
//! services where people publish an image of themselves under their email address.
//!
//! - `GET /api/contacts/{id}/photo`: the contact's Outlook image, or 404.
//! - `PUT /api/contacts/{id}/photo`: saves an image (JPEG or PNG) to the Outlook contact, so Outlook and phones show it.
//! - `GET /api/photos/lookup?email=…&sources=gravatar,github`: the first image found for that address, with where it
//!   came from, or 404. Gravatar is asked with a SHA-256 hash of the address; GitHub with the address itself, and only
//!   a profile whose public email is exactly that address counts.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderName, StatusCode};
use axum::response::IntoResponse;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use tokio::sync::Semaphore;

use crate::card_scans::image_type;
use crate::contacts::{contact_path, extension_path, save_extension};
use crate::server::{no_store, ApiError, ApiResult, AppState};

/// Graph accepts images up to 4 MB; the page sends a small JPEG.
pub const MAX_PHOTO_BYTES: usize = 4_000_000;
/// An image from another service larger than this is not a profile picture.
const MAX_FOUND_BYTES: usize = 2_000_000;
/// Avatars load as cards and rows scroll into view; Graph is asked for a few at a time.
static LOADING: LazyLock<Semaphore> = LazyLock::new(|| Semaphore::new(6));
/// Contacts known to have no image, so scrolling past them again asks Graph nothing. Cleared when one is saved.
static NO_PHOTO: LazyLock<Mutex<HashMap<String, Instant>>> = LazyLock::new(Default::default);
const NO_PHOTO_FOR: Duration = Duration::from_secs(30 * 60);
/// Lookups already made, found or not, so the same address is not sent again. GitHub allows few requests.
type LookupCache = HashMap<(String, Source), (Instant, Option<Found>)>;
static LOOKUPS: LazyLock<Mutex<LookupCache>> = LazyLock::new(Default::default);
const LOOKUP_FOR: Duration = Duration::from_secs(60 * 60);

const PHOTO_SOURCE: HeaderName = HeaderName::from_static("x-photo-source");
const PHOTO_PAGE: HeaderName = HeaderName::from_static("x-photo-page");

fn photo_path(id: &str) -> Result<String, ApiError> {
    Ok(format!("{}/photo/$value", contact_path(id)?))
}

fn no_photo_known(id: &str) -> bool {
    let mut known = NO_PHOTO.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    known.retain(|_, since| since.elapsed() < NO_PHOTO_FOR);
    known.contains_key(id)
}

/// The page asks with a `v` that changes when an image is saved (the contact's last-modified time, which saving an image
/// changes); the window may keep each image for an hour.
const CACHE: &str = "private, max-age=3600";

pub async fn photo(State(state): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let path = photo_path(&id)?;
    // Not kept by the window: an image saved since must show on the next load. Asking again is cheap, since this server
    // remembers which contacts have none.
    let not_found = || ([(header::CACHE_CONTROL, "no-cache")], StatusCode::NOT_FOUND).into_response();
    if no_photo_known(&id) {
        return Ok(not_found());
    }
    let _permit = LOADING.acquire().await.map_err(|_| ApiError::Internal("Image loading stopped.".into()))?;
    match state.graph.get_bytes(&path).await {
        Ok(bytes) if is_placeholder_photo(&bytes) => {
            NO_PHOTO.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).insert(id, Instant::now());
            Ok(not_found())
        }
        Ok(bytes) => {
            let content_type = image_type(&bytes).map_or("image/jpeg", |(content_type, _)| content_type);
            Ok(([(header::CONTENT_TYPE, content_type), (header::CACHE_CONTROL, CACHE)], bytes).into_response())
        }
        Err(error) if error.is_graph_status(StatusCode::NOT_FOUND) => {
            NO_PHOTO.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).insert(id, Instant::now());
            Ok(not_found())
        }
        Err(error) => Err(error.graph_as("Could not load the contact's image.")),
    }
}

/// Marks the image the page saves in place of a removed image: Outlook does not let apps remove a contact's image, so
/// the page saves the contact's initial instead, for Outlook and phones to show. This app shows its own initial then.
const PLACEHOLDER_MARK: &[u8] = b"BetterContacts placeholder";

fn is_placeholder_photo(bytes: &[u8]) -> bool {
    bytes.starts_with(b"\x89PNG") && bytes[..bytes.len().min(256)].windows(PLACEHOLDER_MARK.len()).any(|window| window == PLACEHOLDER_MARK)
}

/// Where a saved image came from, kept on the contact so Find a Different Image can pass over the same one.
const SOURCE_EXTENSION: &str = "com.bettercontacts.photo";

#[derive(Deserialize)]
pub struct SaveQuery {
    /// gravatar, github, logo, or file.
    #[serde(default)]
    source: String,
    /// For a logo, the company domain it is the logo of.
    #[serde(default)]
    domain: String,
}

/// Where the contact's image came from: `{ "source": …, "domain": … }`, or `{}` when not recorded.
pub async fn source(State(state): State<AppState>, Path(id): Path<String>) -> ApiResult {
    match state.graph.get(&extension_path(&id, SOURCE_EXTENSION)?).await {
        Ok(extension) => Ok(no_store(json!({ "source": extension["source"], "domain": extension["domain"] }))),
        Err(error) if error.is_graph_status(StatusCode::NOT_FOUND) => Ok(no_store(json!({}))),
        Err(error) => Err(error.graph_as("Could not load where the image came from.")),
    }
}

async fn record_source(state: &AppState, id: &str, source: &str, domain: &str) {
    let mut fields = Map::new();
    fields.insert("source".into(), json!(source));
    fields.insert("domain".into(), json!(domain));
    if let Err(error) = save_extension(&state.graph, id, SOURCE_EXTENSION, fields).await {
        eprintln!("Could not record where a contact's photo came from: {error:?}");
    }
}

/// Removes the contact's image, so its avatar shows the initial again.
pub async fn remove(State(state): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let path = photo_path(&id)?;
    // Graph documents no way to remove a contact's image, only to replace it; this is tried in case it ever does. When
    // it refuses, the page saves the contact's initial in its place.
    match state.graph.send(axum::http::Method::DELETE, &path, None).await {
        Ok(_) => {}
        Err(error) if error.is_graph_status(StatusCode::NOT_FOUND) => {}
        Err(error) if error.is_graph_status(StatusCode::UNAUTHORIZED) => return Err(ApiError::NotSignedIn),
        Err(_) => return Err(ApiError::Failed(StatusCode::CONFLICT, "Outlook does not let apps remove a contact's image.")),
    }
    if let Ok(extension) = extension_path(&id, SOURCE_EXTENSION) {
        let _ = state.graph.send(axum::http::Method::DELETE, &extension, None).await;
    }
    NO_PHOTO.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).insert(id, Instant::now());
    Ok(StatusCode::NO_CONTENT.into_response())
}

pub async fn save(State(state): State<AppState>, Path(id): Path<String>, Query(query): Query<SaveQuery>, body: Bytes) -> ApiResult {
    let path = photo_path(&id)?;
    if body.len() > MAX_PHOTO_BYTES {
        return Err(ApiError::Failed(StatusCode::PAYLOAD_TOO_LARGE, "The image is too large."));
    }
    let content_type = match image_type(&body) {
        Some((content_type @ ("image/jpeg" | "image/png"), _)) => content_type,
        _ => return Err(ApiError::BadRequest("Contact images must be JPEG or PNG files.")),
    };
    state
        .graph
        .put_bytes(&path, content_type, body.to_vec())
        .await
        .map_err(|error| error.graph_as("Could not save the contact's image."))?;
    let source = ["gravatar", "github", "wikipedia", "web", "logo", "file", "placeholder"].into_iter().find(|name| *name == query.source).unwrap_or("file");
    {
        let mut known = NO_PHOTO.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if source == "placeholder" && is_placeholder_photo(&body) { known.insert(id.clone(), Instant::now()); } else { known.remove(&id); }
    }
    let domain = if source == "logo" { query.domain.trim().to_lowercase() } else { String::new() };
    record_source(&state, &id, source, &domain).await;
    Ok(StatusCode::NO_CONTENT.into_response())
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum Source {
    Gravatar,
    GitHub,
}

impl Source {
    fn parse(name: &str) -> Option<Self> {
        match name.trim() {
            "gravatar" => Some(Self::Gravatar),
            "github" => Some(Self::GitHub),
            _ => None,
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Gravatar => "gravatar",
            Self::GitHub => "github",
        }
    }
}

#[derive(Clone)]
struct Found {
    bytes: Vec<u8>,
    content_type: &'static str,
    /// The public page the image belongs to, so the person can see whose it is before using it.
    page: String,
}

#[derive(Deserialize)]
pub struct LookupQuery {
    email: String,
    #[serde(default)]
    sources: String,
}

/// An address as the services compare it, or `None` when it is not one, or is a placeholder that strangers use too.
fn normalized_email(email: &str) -> Option<String> {
    let email = email.trim().to_lowercase();
    let (local, domain) = email.split_once('@')?;
    let plausible = !local.is_empty() && domain.contains('.') && email.len() <= 254 && !email.contains(char::is_whitespace);
    (plausible && !is_placeholder(local, domain)).then_some(email)
}

/// Reserved example domains (RFC 2606) and no-reply addresses belong to no one: some GitHub accounts list
/// `nobody@example.com` as their public email, so a contact with such an address would get a stranger's image.
fn is_placeholder(local: &str, domain: &str) -> bool {
    let reserved = ["example.com", "example.net", "example.org"].contains(&domain)
        || [".example", ".test", ".invalid", ".localhost"].iter().any(|suffix| domain.ends_with(suffix));
    let no_reply = ["noreply", "no-reply", "donotreply", "do-not-reply"].iter().any(|name| local.starts_with(name))
        || domain.ends_with("noreply.github.com");
    reserved || no_reply
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub async fn lookup(State(state): State<AppState>, Query(query): Query<LookupQuery>) -> ApiResult {
    let email = normalized_email(&query.email).ok_or(ApiError::BadRequest("Invalid email address."))?;
    let http = state.graph.http();
    for source in query.sources.split(',').filter_map(Source::parse) {
        let key = (email.clone(), source);
        let cached = {
            let mut lookups = LOOKUPS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            lookups.retain(|_, (since, _)| since.elapsed() < LOOKUP_FOR);
            lookups.get(&key).map(|(_, found)| found.clone())
        };
        let found = match cached {
            Some(found) => found,
            None => {
                let result = match source {
                    Source::Gravatar => gravatar(http, &email).await,
                    Source::GitHub => github(http, &email).await,
                };
                match result {
                    Ok(found) => {
                        LOOKUPS.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).insert(key, (Instant::now(), found.clone()));
                        found
                    }
                    // Unreachable or rate limited: not remembered, so a later try can still find it.
                    Err(reason) => {
                        eprintln!("Photo lookup on {} failed: {reason}", source.name());
                        None
                    }
                }
            }
        };
        if let Some(found) = found {
            let headers = [
                (header::CONTENT_TYPE, found.content_type.to_string()),
                (header::CACHE_CONTROL, "no-store".to_string()),
                (PHOTO_SOURCE, source.name().to_string()),
                (PHOTO_PAGE, found.page),
            ];
            return Ok((headers, found.bytes).into_response());
        }
    }
    Ok(StatusCode::NOT_FOUND.into_response())
}

/// An image from another service, checked to be one. `Ok(None)` when there is none.
async fn fetch_image(request: reqwest::RequestBuilder) -> Result<Option<(Vec<u8>, &'static str)>, String> {
    let response = request.send().await.map_err(|error| error.to_string())?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !response.status().is_success() {
        return Err(format!("status {}", response.status()));
    }
    let bytes = response.bytes().await.map_err(|error| error.to_string())?;
    if bytes.len() > MAX_FOUND_BYTES {
        return Ok(None);
    }
    Ok(image_type(&bytes).map(|(content_type, _)| (bytes.to_vec(), content_type)))
}

/// `d=404` makes Gravatar say when the address has no image, instead of drawing a placeholder.
async fn gravatar(http: &reqwest::Client, email: &str) -> Result<Option<Found>, String> {
    let hash = hex(&Sha256::digest(email.as_bytes()));
    let image = fetch_image(http.get(format!("https://gravatar.com/avatar/{hash}?s=256&d=404"))).await?;
    Ok(image.map(|(bytes, content_type)| Found { bytes, content_type, page: format!("https://gravatar.com/{hash}") }))
}

fn github_request(http: &reqwest::Client, url: &str) -> reqwest::RequestBuilder {
    http.get(url).header("Accept", "application/vnd.github+json").header("X-GitHub-Api-Version", "2022-11-28")
}

async fn github_json(http: &reqwest::Client, url: &str) -> Result<Value, String> {
    let response = github_request(http, url).send().await.map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err(format!("status {}", response.status()));
    }
    response.json().await.map_err(|error| error.to_string())
}

/// A GitHub account counts only when exactly one has the address as its public email, and its profile confirms it.
async fn github(http: &reqwest::Client, email: &str) -> Result<Option<Found>, String> {
    let query = urlencoding::encode(&format!("{email} in:email")).into_owned();
    let results = github_json(http, &format!("https://api.github.com/search/users?q={query}")).await?;
    let items = results["items"].as_array().cloned().unwrap_or_default();
    let [only] = items.as_slice() else { return Ok(None) };
    let Some(login) = only["login"].as_str() else { return Ok(None) };
    let user = github_json(http, &format!("https://api.github.com/users/{}", urlencoding::encode(login))).await?;
    let confirmed = user["email"].as_str().is_some_and(|public| public.trim().eq_ignore_ascii_case(email));
    let (Some(avatar), Some(page), true) = (user["avatar_url"].as_str(), user["html_url"].as_str(), confirmed) else {
        return Ok(None);
    };
    let separator = if avatar.contains('?') { '&' } else { '?' };
    let image = fetch_image(http.get(format!("{avatar}{separator}s=256"))).await?;
    Ok(image.map(|(bytes, content_type)| Found { bytes, content_type, page: page.to_string() }))
}

#[derive(Deserialize)]
pub struct OpenRequest {
    url: String,
}

/// Opens the page a found image came from in the default browser, so the person can check whose image it is. Only
/// the services the lookup uses, over HTTPS. In the browser build the page opens it itself (409 says so).
pub async fn open_source_page(State(state): State<AppState>, axum::Json(request): axum::Json<OpenRequest>) -> ApiResult {
    let url = source_page(&request.url).ok_or(ApiError::BadRequest("Only the page an image was found on can be opened."))?;
    if state.app.is_none() {
        return Ok(StatusCode::CONFLICT.into_response());
    }
    open_in_browser(url.as_str()).map_err(|error| ApiError::Internal(format!("Could not open the page: {error}")))?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

fn source_page(candidate: &str) -> Option<url::Url> {
    let url = url::Url::parse(candidate).ok()?;
    let host = url.host_str()?;
    let allowed = url.scheme() == "https" && ["gravatar.com", "github.com"].contains(&host) && url.username().is_empty();
    // A company logo's page is the company's own site, checked the same way the logo was fetched.
    let allowed = allowed || url.scheme() == "https" && url.username().is_empty() && url.port().is_none()
        && crate::company_logos::is_public_site(host);
    allowed.then_some(url)
}

fn open_in_browser(url: &str) -> std::io::Result<()> {
    #[cfg(target_os = "macos")]
    let mut command = std::process::Command::new("open");
    #[cfg(windows)]
    let mut command = {
        // `explorer` hands an https URL to the default browser; no shell is involved.
        std::process::Command::new("explorer")
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = std::process::Command::new("xdg-open");
    let mut child = command.arg(url).spawn()?;
    // Waited for on its own thread, so the finished opener does not linger as a zombie process.
    std::thread::spawn(move || child.wait());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_the_placeholder_by_its_mark() {
        let mut marked = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        marked.extend_from_slice(b"\0\0\0\x1atEXtComment\0BetterContacts placeholder");
        assert!(is_placeholder_photo(&marked));
        assert!(!is_placeholder_photo(b"\x89PNG\r\n\x1a\n a real photo"));
        assert!(!is_placeholder_photo(b"\xff\xd8\xff BetterContacts placeholder"));
    }

    #[test]
    fn normalizes_addresses_the_way_the_services_compare_them() {
        assert_eq!(normalized_email("  Ada@Lovelace.DEV ").as_deref(), Some("ada@lovelace.dev"));
        assert_eq!(normalized_email("not an address"), None);
        assert_eq!(normalized_email("ada@localhost"), None);
        assert_eq!(normalized_email("ada lovelace@example.org"), None);
        assert_eq!(normalized_email("ada@lovelace.dev").as_deref(), Some("ada@lovelace.dev"));
    }

    #[test]
    fn skips_placeholder_addresses() {
        for address in ["nobody@example.com", "a@sub.example", "noreply@company.com", "1+ada@users.noreply.github.com"] {
            assert_eq!(normalized_email(address), None, "{address}");
        }
    }

    #[test]
    fn hashes_for_gravatar_with_sha256() {
        // Gravatar's documented example address.
        let hash = hex(&Sha256::digest(b"myemailaddress@example.com"));
        assert_eq!(hash, "84059b07d4be67b806386c0aad8070a23f18836bbaae342275dc0a83414c32ee");
    }

    #[test]
    fn opens_only_the_lookup_services_pages() {
        assert!(source_page("https://gravatar.com/84059b07").is_some());
        assert!(source_page("https://github.com/octocat").is_some());
        assert!(source_page("http://github.com/octocat").is_none());
        assert!(source_page("https://github.com.evil.example/x").is_none());
        assert!(source_page("https://user@github.com/x").is_none());
        assert!(source_page("file:///etc/passwd").is_none());
    }

    #[test]
    fn reads_only_known_sources() {
        let sources: Vec<_> = "github, gravatar,linkedin".split(',').filter_map(Source::parse).collect();
        assert_eq!(sources, [Source::GitHub, Source::Gravatar]);
    }
}
