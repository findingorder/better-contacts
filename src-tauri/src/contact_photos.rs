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
use serde::{Deserialize, Serialize};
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

/// A contact's saved image, for the AI agent to offer: `None` when it has none, or only the placeholder initial.
pub(crate) async fn contact_image(state: &AppState, id: &str) -> Result<Option<Vec<u8>>, ApiError> {
    let path = photo_path(id)?;
    if no_photo_known(id) {
        return Ok(None);
    }
    let _permit = LOADING.acquire().await.map_err(|_| ApiError::Internal("Image loading stopped.".into()))?;
    match state.graph.get_bytes(&path).await {
        Ok(bytes) if is_placeholder_photo(&bytes) || image_type(&bytes).is_none() => Ok(None),
        Ok(bytes) => Ok(Some(bytes)),
        Err(error) if error.is_graph_status(StatusCode::NOT_FOUND) => {
            NO_PHOTO.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).insert(id.to_string(), Instant::now());
            Ok(None)
        }
        Err(error) => Err(error),
    }
}

/// Marks the image the page saves in place of a removed image: Outlook does not let apps remove a contact's image, so
/// the page saves the contact's initial instead, for Outlook and phones to show. This app shows its own initial then.
const PLACEHOLDER_MARK: &[u8] = b"BetterContacts placeholder";

fn is_placeholder_photo(bytes: &[u8]) -> bool {
    bytes.starts_with(b"\x89PNG") && bytes[..bytes.len().min(256)].windows(PLACEHOLDER_MARK.len()).any(|window| window == PLACEHOLDER_MARK)
}

/// Where a saved image came from, kept on the contact so Find a Different Image can pass over the same one.
pub(crate) const SOURCE_EXTENSION: &str = "com.bettercontacts.photo";

#[derive(Deserialize)]
pub struct SaveQuery {
    /// gravatar, github, logo, or file.
    #[serde(default)]
    source: String,
    /// For a logo, the company domain it is the logo of.
    #[serde(default)]
    domain: String,
}

/// Where the contact's image came from: `{ "source": …, "domain": …, "original": …, "settings": … }`, or `{}` when not
/// recorded. `original` says whether the image it was cut from is kept in OneDrive; `settings`, how it was cut.
pub async fn source(State(state): State<AppState>, Path(id): Path<String>) -> ApiResult {
    match image_record(&state, &id).await? {
        Some(record) => Ok(no_store(json!({
            "source": record["source"], "domain": record["domain"],
            "original": record["originalFile"].as_str().is_some_and(|file| !file.is_empty()), "settings": record["settings"],
        }))),
        None => Ok(no_store(json!({}))),
    }
}

/// What is recorded on the contact about its image, if anything.
async fn image_record(state: &AppState, id: &str) -> Result<Option<Value>, ApiError> {
    match state.graph.get(&extension_path(id, SOURCE_EXTENSION)?).await {
        Ok(extension) => Ok(Some(extension)),
        Err(error) if error.is_graph_status(StatusCode::NOT_FOUND) => Ok(None),
        Err(error) => Err(error.graph_as("Could not load where the image came from.")),
    }
}

/// Records where a newly saved image came from. Any original kept for the image it replaces no longer applies; the
/// page sends the new one's original next.
async fn record_source(state: &AppState, id: &str, source: &str, domain: &str) {
    let old_file = image_record(state, id).await.ok().flatten().and_then(|record| record["originalFile"].as_str().map(str::to_string));
    let mut fields = Map::new();
    fields.insert("source".into(), json!(source));
    fields.insert("domain".into(), json!(domain));
    fields.insert("originalFile".into(), json!(""));
    // Outlook refuses a null value in an open extension; an empty string stands for no settings.
    fields.insert("settings".into(), json!(""));
    if let Err(error) = save_extension(&state.graph, id, SOURCE_EXTENSION, fields).await {
        eprintln!("Could not record where a contact's image came from: {error:?}");
    }
    if let Some(file) = old_file.filter(|file| !file.is_empty()) {
        delete_original_file(&state.graph, &file).await;
    }
}

/// Original images, kept beside the card scans in the app's own OneDrive folder, since an Outlook contact holds only
/// the small square cut from one. Adjust Cropping starts from the original.
const ORIGINALS_FOLDER: &str = "Contact%20images";
/// Graph takes files this large in one request; the page shrinks larger originals first.
pub const MAX_ORIGINAL_BYTES: usize = 12_000_000;

/// How the saved image was cut from its original, as the page describes it.
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ImageSettings {
    crop: Option<Crop>,
    /// The room around the image on the stage the crop was made on, as a share of its longer side.
    margin: Option<f64>,
    #[serde(default)]
    transparent: bool,
    #[serde(default)]
    extend: bool,
    background: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct Crop {
    x: f64,
    y: f64,
    size: f64,
}

impl ImageSettings {
    fn is_valid(&self) -> bool {
        let crop_ok = self.crop.as_ref().is_none_or(|crop| {
            [crop.x, crop.y, crop.size].iter().all(|value| value.is_finite() && (0.0..=1.0).contains(value)) && crop.size > 0.0
        });
        let background_ok = self.background.as_deref().is_none_or(|color| {
            color.len() <= 40 && color.chars().all(|c| c.is_ascii_alphanumeric() || "#(),. %".contains(c))
        });
        let margin_ok = self.margin.is_none_or(|margin| margin.is_finite() && (0.0..=2.0).contains(&margin));
        crop_ok && margin_ok && background_ok
    }
}

#[derive(Deserialize)]
pub struct OriginalQuery {
    /// `ImageSettings` as JSON.
    settings: String,
}

/// The file name of a contact's original: from a hash of its ID, which has characters file names may not.
fn original_file_name(id: &str, extension: &str) -> String {
    format!("{}.{extension}", &hex(&Sha256::digest(id.as_bytes()))[..32])
}

fn original_path(file: &str) -> String {
    format!("/me/drive/special/approot:/{ORIGINALS_FOLDER}/{}:", urlencoding::encode(file))
}

async fn delete_original_file(graph: &crate::graph::Graph, file: &str) {
    match graph.send(axum::http::Method::DELETE, &original_path(file), None).await {
        Ok(_) => {}
        Err(error) if error.is_graph_status(StatusCode::NOT_FOUND) => {}
        Err(error) => eprintln!("Could not delete a contact's original image: {error:?}"),
    }
}

/// `PUT /api/contacts/{id}/photo/original?settings=…`: keeps the image the contact's saved image was cut from, and how.
pub async fn save_original(State(state): State<AppState>, Path(id): Path<String>, Query(query): Query<OriginalQuery>, body: Bytes) -> ApiResult {
    contact_path(&id)?;
    if body.len() > MAX_ORIGINAL_BYTES {
        return Err(ApiError::Failed(StatusCode::PAYLOAD_TOO_LARGE, "The original image is too large."));
    }
    let settings: ImageSettings = serde_json::from_str(&query.settings).map_err(|_| ApiError::BadRequest("Invalid image settings."))?;
    if !settings.is_valid() {
        return Err(ApiError::BadRequest("Invalid image settings."));
    }
    let (content_type, extension) = match image_type(&body) {
        Some((content_type @ "image/jpeg", _)) => (content_type, "jpg"),
        Some((content_type @ "image/png", _)) => (content_type, "png"),
        Some((content_type @ "image/webp", _)) => (content_type, "webp"),
        _ => return Err(ApiError::BadRequest("Original images must be JPEG, PNG or WebP files.")),
    };
    keep_original(&state, &id, &body, content_type, extension, &settings).await?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// Keeps an original in OneDrive and records it, with how the saved image was cut from it, on the contact.
async fn keep_original(state: &AppState, id: &str, body: &[u8], content_type: &str, extension: &str, settings: &ImageSettings) -> Result<(), ApiError> {
    let record = image_record(state, id).await?.unwrap_or_else(|| json!({}));
    let file = original_file_name(id, extension);
    state.graph.put_bytes(&format!("{}/content", original_path(&file)), content_type, body.to_vec()).await
        .map_err(|error| error.graph_as("Could not keep the original image in OneDrive."))?;
    let mut fields = Map::new();
    fields.insert("source".into(), record["source"].clone());
    fields.insert("domain".into(), record["domain"].clone());
    fields.insert("originalFile".into(), json!(file));
    fields.insert("settings".into(), serde_json::to_value(settings).unwrap_or_else(|_| json!("")));
    save_extension(&state.graph, id, SOURCE_EXTENSION, fields).await
        .map_err(|error| error.graph_as("Could not record the original image."))?;
    if let Some(old) = record["originalFile"].as_str().filter(|old| !old.is_empty() && *old != file) {
        delete_original_file(&state.graph, old).await;
    }
    Ok(())
}

#[derive(Deserialize)]
pub struct LinkedInQuery {
    /// `saved` when the LinkedIn address was just saved, `opened` when the contact was opened.
    #[serde(default)]
    when: String,
}

/// LinkedIn profiles already tried this session for contacts opened, so a profile with no public picture is not asked
/// again each time the contact is opened.
static LINKEDIN_TRIED: LazyLock<Mutex<std::collections::HashSet<String>>> = LazyLock::new(Default::default);

/// `POST /api/contacts/{id}/photo/linkedin?when=saved|opened`: gives a contact that shows only its initial the picture
/// on its LinkedIn profile, saved as any other image is (with the picture kept as the original). `{ "saved": true }`
/// when it did; `{ "saved": false }` when the contact has an image, has no LinkedIn profile, the person removed its
/// image (for `opened`), or the profile shows no picture to visitors who are not signed in.
pub async fn use_linkedin_picture(State(state): State<AppState>, Path(id): Path<String>, Query(query): Query<LinkedInQuery>) -> ApiResult {
    let path = photo_path(&id)?;
    let not_saved = || Ok(no_store(json!({ "saved": false })));
    let profile = crate::contacts::linked_in_of(&state.graph, &id).await.map_err(|error| error.graph_as("Could not load the LinkedIn profile."))?;
    if profile.is_empty() {
        return not_saved();
    }
    let opened = query.when != "saved";
    if opened {
        let tried = format!("{id} {profile}");
        if !LINKEDIN_TRIED.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).insert(tried) {
            return not_saved();
        }
    }
    if contact_image(&state, &id).await.map_err(|error| error.graph_as("Could not load the contact's image."))?.is_some() {
        return not_saved();
    }
    // An image the person removed stays removed when the contact is merely opened.
    if opened && image_record(&state, &id).await?.is_some_and(|record| record["source"] == "placeholder") {
        return not_saved();
    }
    let Some(picture) = linkedin_picture(&profile).await else { return not_saved() };
    let (content_type, extension) = match image_type(&picture) {
        Some((content_type @ "image/jpeg", _)) => (content_type, "jpg"),
        Some((content_type @ "image/png", _)) => (content_type, "png"),
        _ => return not_saved(),
    };
    crate::contact_queries::forget_contacts();
    state.graph.put_bytes(&path, content_type, picture.clone()).await.map_err(|error| error.graph_as("Could not save the contact's image."))?;
    NO_PHOTO.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).remove(&id);
    record_source(&state, &id, "linkedin", "").await;
    let whole = ImageSettings { crop: Some(Crop { x: 0.0, y: 0.0, size: 1.0 }), margin: None, transparent: false, extend: false, background: None };
    // Accounts without OneDrive keep no originals; the image itself is saved.
    if let Err(error) = keep_original(&state, &id, &picture, content_type, extension, &whole).await {
        eprintln!("Could not keep the LinkedIn picture as the original: {error:?}");
    }
    Ok(no_store(json!({ "saved": true })))
}

/// `GET /api/contacts/{id}/photo/linkedin`: the picture on the contact's LinkedIn profile, not saved, for Use LinkedIn
/// Image to open in the cropping panel. 404 when the contact has no profile address, or the profile shows no picture.
pub async fn linkedin_picture_image(State(state): State<AppState>, Path(id): Path<String>) -> ApiResult {
    contact_path(&id)?;
    let profile = crate::contacts::linked_in_of(&state.graph, &id).await.map_err(|error| error.graph_as("Could not load the LinkedIn profile."))?;
    let none = || ApiError::Failed(StatusCode::NOT_FOUND, "LinkedIn shows no picture on this profile to visitors who are not signed in.");
    if profile.is_empty() {
        return Err(ApiError::Failed(StatusCode::NOT_FOUND, "The contact has no LinkedIn profile."));
    }
    let picture = linkedin_picture(&profile).await.ok_or_else(none)?;
    let content_type = image_type(&picture).map(|(content_type, _)| content_type).ok_or_else(none)?;
    Ok(([(header::CONTENT_TYPE, content_type), (header::CACHE_CONTROL, "no-store")], picture).into_response())
}

/// The member's own picture on a public LinkedIn profile page, as LinkedIn gives it for sharing the page. `None` when
/// LinkedIn sends the visitor elsewhere (to sign in, say), or the member has no picture or shows it only to members.
async fn linkedin_picture(profile: &str) -> Option<Vec<u8>> {
    use crate::company_logos::{fetch, sharing_images, Limit, MAX_PAGE_BYTES};
    let page_url = url::Url::parse(profile).ok()?;
    let (page, final_url) = fetch(&page_url, Limit::PageHead(MAX_PAGE_BYTES)).await.ok()??;
    if !is_linkedin_profile(&final_url) {
        return None;
    }
    let page = String::from_utf8_lossy(&page);
    let picture = sharing_images(&page, &final_url).into_iter().find(is_linkedin_picture)?;
    let (bytes, _) = fetch(&picture, Limit::Refuse(MAX_FOUND_BYTES)).await.ok()??;
    Some(bytes)
}

fn is_linkedin_profile(url: &url::Url) -> bool {
    url.host_str().is_some_and(|host| host == "linkedin.com" || host.ends_with(".linkedin.com")) && url.path().starts_with("/in/")
}

/// A member's profile picture, not LinkedIn's stand-in for members without one or a page's banner.
fn is_linkedin_picture(url: &url::Url) -> bool {
    url.host_str().is_some_and(|host| host == "media.licdn.com") && url.path().contains("/profile-displayphoto")
}

/// `GET /api/contacts/{id}/photo/original`: the image the contact's saved image was cut from, or 404.
pub async fn original(State(state): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let file = image_record(&state, &id).await?.and_then(|record| record["originalFile"].as_str().map(str::to_string)).unwrap_or_default();
    if file.is_empty() {
        return Err(ApiError::Failed(StatusCode::NOT_FOUND, "No original is kept for this image."));
    }
    let bytes = state.graph.get_bytes(&format!("{}/content", original_path(&file))).await
        .map_err(|error| error.graph_as("Could not load the original image from OneDrive."))?;
    let content_type = image_type(&bytes).map_or("application/octet-stream", |(content_type, _)| content_type);
    Ok(([(header::CONTENT_TYPE, content_type), (header::CACHE_CONTROL, "no-store")], bytes).into_response())
}

/// Deletes the original kept for a contact's image, as the contact itself is deleted.
pub async fn delete_original(graph: &crate::graph::Graph, id: &str) {
    let Ok(path) = extension_path(id, SOURCE_EXTENSION) else { return };
    if let Ok(record) = graph.get(&path).await {
        if let Some(file) = record["originalFile"].as_str().filter(|file| !file.is_empty()) {
            delete_original_file(graph, file).await;
        }
    }
}

/// Removes the contact's image, so its avatar shows the initial again.
pub async fn remove(State(state): State<AppState>, Path(id): Path<String>) -> ApiResult {
    crate::contact_queries::forget_contacts();
    let path = photo_path(&id)?;
    // Graph documents no way to remove a contact's image, only to replace it; this is tried in case it ever does. When
    // it refuses, the page saves the contact's initial in its place.
    match state.graph.send(axum::http::Method::DELETE, &path, None).await {
        Ok(_) => {}
        Err(error) if error.is_graph_status(StatusCode::NOT_FOUND) => {}
        Err(error) if error.is_graph_status(StatusCode::UNAUTHORIZED) => return Err(ApiError::NotSignedIn),
        Err(_) => return Err(ApiError::Failed(StatusCode::CONFLICT, "Outlook does not let apps remove a contact's image.")),
    }
    delete_original(&state.graph, &id).await;
    if let Ok(extension) = extension_path(&id, SOURCE_EXTENSION) {
        let _ = state.graph.send(axum::http::Method::DELETE, &extension, None).await;
    }
    NO_PHOTO.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).insert(id, Instant::now());
    Ok(StatusCode::NO_CONTENT.into_response())
}

pub async fn save(State(state): State<AppState>, Path(id): Path<String>, Query(query): Query<SaveQuery>, body: Bytes) -> ApiResult {
    crate::contact_queries::forget_contacts();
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
    let source = ["gravatar", "github", "wikipedia", "web", "logo", "linkedin", "file", "placeholder"].into_iter().find(|name| *name == query.source).unwrap_or("file");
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

pub(crate) fn hex(bytes: &[u8]) -> String {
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
    fn knows_linkedin_profiles_and_pictures() {
        let url = |address: &str| url::Url::parse(address).unwrap();
        assert!(is_linkedin_profile(&url("https://www.linkedin.com/in/ada")));
        assert!(!is_linkedin_profile(&url("https://www.linkedin.com/authwall?trk=x")));
        assert!(!is_linkedin_profile(&url("https://evil.example/in/ada")));
        assert!(is_linkedin_picture(&url("https://media.licdn.com/dms/image/v2/X/profile-displayphoto-shrink_200_200/0/1?e=1")));
        assert!(!is_linkedin_picture(&url("https://static.licdn.com/aero-v1/sc/h/ghost.png")));
        assert!(!is_linkedin_picture(&url("https://media.licdn.com/dms/image/v2/X/profile-displaybackgroundimage-shrink_350_1400/0/1")));
    }

    #[test]
    fn checks_image_settings_from_the_page() {
        let parse = |text: &str| serde_json::from_str::<ImageSettings>(text).map(|settings| settings.is_valid()).unwrap_or(false);
        assert!(parse(r##"{"crop":{"x":0.1,"y":0.2,"size":0.5},"transparent":false,"extend":true,"background":"#ffffff"}"##));
        assert!(parse(r#"{}"#));
        assert!(!parse(r#"{"crop":{"x":-0.1,"y":0,"size":0.5}}"#));
        assert!(!parse(r#"{"crop":{"x":0,"y":0,"size":0}}"#));
        assert!(!parse(r#"{"background":"red;} body{display:none"}"#));
    }

    #[test]
    fn names_originals_by_a_hash_of_the_contact() {
        let name = original_file_name("AAMkAD/+=x", "png");
        assert_eq!(name.len(), 36);
        assert!(name.ends_with(".png") && name[..32].chars().all(|c| c.is_ascii_hexdigit()));
        assert_eq!(name, original_file_name("AAMkAD/+=x", "png"));
    }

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
