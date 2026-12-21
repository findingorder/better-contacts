//! `/api/contacts/{id}/scans`: images of a contact's business card, such as the front and back.
//!
//! Outlook contacts have no place for them, so each scan is a file in the app's own OneDrive folder
//! (`Apps/Better Contacts/Card scans`) or, when the account has no OneDrive, an attachment on a message in a
//! "Better Contacts card scans" mail folder. The list of a contact's scans, with where each one is, is kept in an
//! open extension on the contact.

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{header, Method, StatusCode};
use axum::response::IntoResponse;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::contacts::{contact_path, extension_path, save_extension};
use crate::graph::Graph;
use crate::server::{no_store, ApiError, ApiResult, AppState};

pub(crate) const SCANS_EXTENSION: &str = "com.bettercontacts.cardScans";
const MAIL_FOLDER_NAME: &str = "Better Contacts card scans";
/// The client shrinks scans well below this. Graph accepts at most 4 MB per request, and a mailbox attachment
/// grows by a third when it is encoded for the request.
pub const MAX_SCAN_BYTES: usize = 2_500_000;
const MAX_SCANS: usize = 10;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Scan {
    id: String,
    content_type: String,
    added: String,
    #[serde(flatten)]
    location: Location,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "store", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum Location {
    OneDrive { item_id: String },
    Mailbox { message_id: String },
}

impl Scan {
    /// What the client sees: no storage IDs.
    fn summary(&self) -> Value {
        let store = match self.location {
            Location::OneDrive { .. } => "oneDrive",
            Location::Mailbox { .. } => "mailbox",
        };
        json!({ "id": self.id, "contentType": self.content_type, "added": self.added, "store": store })
    }
}

/// The contact's scans. The extension is a JSON string so Graph stores the list exactly as written.
async fn load(graph: &Graph, contact_id: &str) -> Result<Vec<Scan>, ApiError> {
    match graph.get(&extension_path(contact_id, SCANS_EXTENSION)?).await {
        Ok(extension) => Ok(extension["scans"].as_str().and_then(|scans| serde_json::from_str(scans).ok()).unwrap_or_default()),
        Err(error) if error.is_graph_status(StatusCode::NOT_FOUND) => Ok(Vec::new()),
        Err(error) => Err(error),
    }
}

async fn store(graph: &Graph, contact_id: &str, scans: &[Scan]) -> Result<(), ApiError> {
    let mut fields = Map::new();
    fields.insert("scans".into(), Value::String(serde_json::to_string(scans).expect("scans serialize")));
    save_extension(graph, contact_id, SCANS_EXTENSION, fields).await
}

/// The ID of the first scan in a contact's card scans extension, as the contact list reads it; `None` for any other
/// extension, or when there are no scans.
pub(crate) fn first_scan_id(extension: &Value) -> Option<String> {
    let is_scans = extension["extensionName"].as_str() == Some(SCANS_EXTENSION)
        || extension["id"].as_str().is_some_and(|id| id.ends_with(SCANS_EXTENSION));
    if !is_scans {
        return None;
    }
    let scans: Vec<Scan> = serde_json::from_str(extension["scans"].as_str()?).ok()?;
    scans.into_iter().next().map(|scan| scan.id)
}

pub async fn list(State(state): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let scans = load(&state.graph, &id).await.map_err(|error| error.graph_as("Could not load the card scans."))?;
    Ok(no_store(Value::Array(scans.iter().map(Scan::summary).collect())))
}

/// The body is the image itself: JPEG, PNG, or WebP.
pub async fn add(State(state): State<AppState>, Path(id): Path<String>, body: Bytes) -> ApiResult {
    if body.len() > MAX_SCAN_BYTES {
        return Err(ApiError::Failed(StatusCode::PAYLOAD_TOO_LARGE, "The scan is too large."));
    }
    let (content_type, extension) = image_type(&body).ok_or(ApiError::BadRequest("Card scans must be JPEG, PNG, or WebP images."))?;
    let graph = &state.graph;
    let mut scans = load(graph, &id).await.map_err(|error| error.graph_as("Could not load the card scans."))?;
    if scans.len() >= MAX_SCANS {
        return Err(ApiError::Failed(StatusCode::CONFLICT, "A contact can have at most 10 card scans."));
    }

    let scan_id = URL_SAFE_NO_PAD.encode(rand::random::<[u8; 12]>());
    let file_name = format!("{scan_id}.{extension}");
    let location = match save_to_onedrive(graph, &file_name, content_type, body.to_vec()).await {
        Ok(location) => location,
        Err(ApiError::Graph { status, body: reason }) if status != StatusCode::UNAUTHORIZED => {
            eprintln!("OneDrive is not available ({status}), so the card scan goes in the mailbox: {reason}");
            save_to_mailbox(graph, &id, &file_name, content_type, &body)
                .await
                .map_err(|error| error.graph_as("Could not save the card scan."))?
        }
        Err(error) => return Err(error.graph_as("Could not save the card scan.")),
    };
    let scan = Scan { id: scan_id, content_type: content_type.into(), added: chrono::Utc::now().to_rfc3339(), location };
    scans.push(scan.clone());
    if let Err(error) = store(graph, &id, &scans).await {
        delete_stored(graph, &scan.location).await;
        return Err(error.graph_as("Could not save the card scan."));
    }
    Ok((StatusCode::CREATED, no_store(scan.summary())).into_response())
}

pub async fn image(State(state): State<AppState>, Path((id, scan_id)): Path<(String, String)>) -> ApiResult {
    let graph = &state.graph;
    let scans = load(graph, &id).await.map_err(|error| error.graph_as("Could not load the card scan."))?;
    let scan = scans.into_iter().find(|scan| scan.id == scan_id).ok_or(ApiError::Failed(StatusCode::NOT_FOUND, "Card scan not found."))?;
    let bytes = match &scan.location {
        Location::OneDrive { item_id } => graph.get_bytes(&format!("/me/drive/items/{}/content", urlencoding::encode(item_id))).await,
        Location::Mailbox { message_id } => mailbox_image(graph, message_id).await,
    }
    .map_err(|error| error.graph_as("Could not load the card scan. It may have been deleted outside Better Contacts."))?;
    // A scan never changes, so the window may keep it while it is open.
    Ok(([(header::CONTENT_TYPE, scan.content_type), (header::CACHE_CONTROL, "private, max-age=3600".into())], bytes).into_response())
}

/// A small copy of a scan, for the card view. OneDrive makes one itself; a scan in the mailbox has none, so the whole
/// image is sent and the page shrinks it.
pub async fn thumbnail(State(state): State<AppState>, Path((id, scan_id)): Path<(String, String)>) -> ApiResult {
    let graph = &state.graph;
    let scans = load(graph, &id).await.map_err(|error| error.graph_as("Could not load the card scan."))?;
    let scan = scans.into_iter().find(|scan| scan.id == scan_id).ok_or(ApiError::Failed(StatusCode::NOT_FOUND, "Card scan not found."))?;
    let small = match &scan.location {
        Location::OneDrive { item_id } => {
            let path = format!("/me/drive/items/{}/thumbnails/0/medium/content", urlencoding::encode(item_id));
            graph.get_bytes(&path).await.ok().filter(|bytes| image_type(bytes).is_some())
        }
        Location::Mailbox { .. } => None,
    };
    let (content_type, bytes) = match small {
        Some(bytes) => (image_type(&bytes).map_or("image/jpeg", |(content_type, _)| content_type).to_string(), bytes),
        None => {
            let bytes = match &scan.location {
                Location::OneDrive { item_id } => graph.get_bytes(&format!("/me/drive/items/{}/content", urlencoding::encode(item_id))).await,
                Location::Mailbox { message_id } => mailbox_image(graph, message_id).await,
            }
            .map_err(|error| error.graph_as("Could not load the card scan. It may have been deleted outside Better Contacts."))?;
            (scan.content_type, bytes)
        }
    };
    // A scan never changes under its ID, so the window may keep its thumbnail for the day.
    Ok(([(header::CONTENT_TYPE, content_type), (header::CACHE_CONTROL, "private, max-age=86400".into())], bytes).into_response())
}

pub async fn remove(State(state): State<AppState>, Path((id, scan_id)): Path<(String, String)>) -> ApiResult {
    let graph = &state.graph;
    let mut scans = load(graph, &id).await.map_err(|error| error.graph_as("Could not delete the card scan."))?;
    let Some(position) = scans.iter().position(|scan| scan.id == scan_id) else {
        return Ok(StatusCode::NO_CONTENT.into_response());
    };
    let scan = scans.remove(position);
    store(graph, &id, &scans).await.map_err(|error| error.graph_as("Could not delete the card scan."))?;
    delete_stored(graph, &scan.location).await;
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// Deletes every scan of a contact that is about to be deleted. Failures only leave a file behind, so they are logged.
pub async fn delete_all(graph: &Graph, contact_id: &str) {
    match load(graph, contact_id).await {
        Ok(scans) => {
            for scan in scans {
                delete_stored(graph, &scan.location).await;
            }
        }
        Err(error) if matches!(error, ApiError::Graph { .. }) => eprintln!("Could not look up card scans to delete: {error:?}"),
        Err(_) => {}
    }
}

async fn delete_stored(graph: &Graph, location: &Location) {
    let path = match location {
        Location::OneDrive { item_id } => format!("/me/drive/items/{}", urlencoding::encode(item_id)),
        Location::Mailbox { message_id } => format!("/me/messages/{}", urlencoding::encode(message_id)),
    };
    match graph.send(Method::DELETE, &path, None).await {
        Ok(_) => {}
        Err(error) if error.is_graph_status(StatusCode::NOT_FOUND) => {}
        Err(error) => eprintln!("Could not delete a card scan: {error:?}"),
    }
}

async fn save_to_onedrive(graph: &Graph, file_name: &str, content_type: &str, bytes: Vec<u8>) -> Result<Location, ApiError> {
    let path = format!("/me/drive/special/approot:/Card%20scans/{}:/content", urlencoding::encode(file_name));
    let item = graph.put_bytes(&path, content_type, bytes).await?;
    let item_id = item["id"].as_str().ok_or_else(|| ApiError::Internal("OneDrive did not return the scan's ID.".into()))?;
    Ok(Location::OneDrive { item_id: item_id.into() })
}

/// Saves the scan as the attachment of a message in the card scans mail folder, one message per scan.
async fn save_to_mailbox(graph: &Graph, contact_id: &str, file_name: &str, content_type: &str, bytes: &[u8]) -> Result<Location, ApiError> {
    let contact = graph.get(&format!("{}?$select=displayName", contact_path(contact_id)?)).await?;
    let name = contact["displayName"].as_str().filter(|name| !name.trim().is_empty()).unwrap_or("a contact");
    let folder_id = mail_folder(graph).await?;
    let message = json!({
        "subject": format!("Business card: {name}"),
        "body": {
            "contentType": "text",
            "content": format!("Better Contacts keeps this scan of {name}'s business card here. Deleting this message deletes the scan."),
        },
        "attachments": [{
            "@odata.type": "#microsoft.graph.fileAttachment",
            "name": file_name,
            "contentType": content_type,
            "contentBytes": STANDARD.encode(bytes),
        }],
    });
    let path = format!("/me/mailFolders/{}/messages", urlencoding::encode(&folder_id));
    let created = graph.send(Method::POST, &path, Some(&message)).await?;
    let message_id = created["id"].as_str().ok_or_else(|| ApiError::Internal("Outlook did not return the scan's message ID.".into()))?;
    Ok(Location::Mailbox { message_id: message_id.into() })
}

/// The ID of the top-level card scans mail folder, created on first use.
async fn mail_folder(graph: &Graph) -> Result<String, ApiError> {
    let filter = urlencoding::encode(&format!("displayName eq '{MAIL_FOLDER_NAME}'")).into_owned();
    let find = format!("/me/mailFolders?$filter={filter}&$select=id");
    let found = |folders: &Value| folders["value"][0]["id"].as_str().map(str::to_string);
    if let Some(id) = found(&graph.get(&find).await?) {
        return Ok(id);
    }
    match graph.send(Method::POST, "/me/mailFolders", Some(&json!({ "displayName": MAIL_FOLDER_NAME }))).await {
        Ok(created) => created["id"].as_str().map(str::to_string),
        // Created by another request in the meantime.
        Err(error) if error.is_graph_status(StatusCode::CONFLICT) => found(&graph.get(&find).await?),
        Err(error) => return Err(error),
    }
    .ok_or_else(|| ApiError::Internal("Outlook did not return the card scans folder.".into()))
}

async fn mailbox_image(graph: &Graph, message_id: &str) -> Result<Vec<u8>, ApiError> {
    let attachments = graph.get(&format!("/me/messages/{}/attachments", urlencoding::encode(message_id))).await?;
    attachments["value"]
        .as_array()
        .into_iter()
        .flatten()
        .find_map(|attachment| attachment["contentBytes"].as_str())
        .and_then(|encoded| STANDARD.decode(encoded).ok())
        .ok_or(ApiError::Failed(StatusCode::NOT_FOUND, "The card scan's message has no image."))
}

/// Recognizes the image from its first bytes rather than trusting the request.
pub(crate) fn image_type(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some(("image/jpeg", "jpg"))
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(("image/png", "png"))
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some(("image/webp", "webp"))
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_first_scan_in_the_list_extension() {
        let scans = r#"[{"id":"front","contentType":"image/jpeg","added":"2026-12-20T00:00:00Z","store":"oneDrive","itemId":"A"},
            {"id":"back","contentType":"image/jpeg","added":"2026-12-20T00:00:00Z","store":"mailbox","messageId":"B"}]"#;
        let extension = json!({ "id": format!("Microsoft.OutlookServices.OpenTypeExtension.{SCANS_EXTENSION}"), "scans": scans });
        assert_eq!(first_scan_id(&extension).as_deref(), Some("front"));
        assert_eq!(first_scan_id(&json!({ "extensionName": SCANS_EXTENSION, "scans": "[]" })), None);
        assert_eq!(first_scan_id(&json!({ "extensionName": "com.bettercontacts.favorite", "favorite": true })), None);
    }
}
