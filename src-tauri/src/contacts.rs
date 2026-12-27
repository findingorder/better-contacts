//! `/api/contacts`: the signed-in user's Outlook contacts, with favorites kept in an open extension on each contact.
//! Card scans are in `card_scans`.

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{Method, StatusCode};
use axum::response::IntoResponse;
use axum::Json;
use serde_json::{json, Map, Value};

use crate::card_scans;
use crate::graph::{Graph, GRAPH_BASE};
use crate::server::{json_body, no_store, ApiError, ApiResult, AppState};

const FAVORITE_EXTENSION: &str = "com.bettercontacts.favorite";
const TEXT_FIELDS: &[&str] = &[
    "displayName", "title", "givenName", "middleName", "surname", "generation", "initials", "nickName", "fileAs",
    "yomiGivenName", "yomiSurname", "yomiCompanyName", "companyName", "jobTitle", "department", "profession",
    "officeLocation", "businessHomePage", "assistantName", "manager", "spouseName", "personalNotes", "mobilePhone",
];
const STRING_LIST_FIELDS: &[&str] = &["businessPhones", "homePhones", "imAddresses", "categories", "children"];
const ADDRESS_FIELDS: &[&str] = &["homeAddress", "businessAddress", "otherAddress"];
const SINGLE_EMAIL_FIELDS: &[&str] = &["primaryEmailAddress", "secondaryEmailAddress", "tertiaryEmailAddress"];
const ADDRESS_PARTS: &[&str] = &["street", "city", "state", "postalCode", "countryOrRegion"];

pub(crate) fn contact_path(id: &str) -> Result<String, ApiError> {
    if id.is_empty() || id == "." || id == ".." {
        return Err(ApiError::BadRequest("Invalid contact ID."));
    }
    Ok(format!("/me/contacts/{}", urlencoding::encode(id)))
}

/// Every contact with what the list shows: `favorite`, and `cardScanId`, the first of its card scans (the front),
/// which the card view shows a thumbnail of. Both come from the contact's open extensions, read in the same request.
pub async fn list(State(state): State<AppState>) -> ApiResult {
    let favorite = extension_id(FAVORITE_EXTENSION);
    let scans = extension_id(card_scans::SCANS_EXTENSION);
    match list_with(&state, &format!("id eq '{favorite}' or id eq '{scans}'")).await {
        // Should Graph refuse to read two extensions at once, the list still loads, only without the thumbnails.
        Err(error) if error.is_graph_status(StatusCode::BAD_REQUEST) => {
            eprintln!("Could not read card scans with the contact list, so it is shown without them: {error:?}");
            list_with(&state, &format!("id eq '{favorite}'")).await
        }
        result => result,
    }
}

async fn list_with(state: &AppState, extension_filter: &str) -> ApiResult {
    let expand = urlencoding::encode(&format!("extensions($filter={extension_filter})")).into_owned();
    let mut next = Some(format!(
        "/me/contacts?$top=200&$select=id,displayName,givenName,surname,companyName,jobTitle,businessHomePage,emailAddresses,\
         businessPhones,homePhones,mobilePhone,businessAddress,homeAddress,otherAddress,lastModifiedDateTime&$orderby=displayName&$expand={expand}"
    ));
    let mut contacts = Vec::new();
    while let Some(path) = next.take() {
        let mut page = state.graph.get(&path).await?;
        for mut contact in page["value"].as_array_mut().map(std::mem::take).unwrap_or_default() {
            let Some(fields) = contact.as_object_mut() else { continue };
            let extensions = fields.remove("extensions").and_then(|extensions| extensions.as_array().cloned()).unwrap_or_default();
            let favorite = extensions.iter().any(|extension| extension["favorite"] == Value::Bool(true));
            fields.insert("favorite".into(), Value::Bool(favorite));
            let card_scan = extensions.iter().find_map(card_scans::first_scan_id);
            fields.insert("cardScanId".into(), card_scan.map_or(Value::Null, Value::String));
            contacts.push(contact);
        }
        next = page["@odata.nextLink"].as_str().filter(|link| link.starts_with(GRAPH_BASE)).map(str::to_string);
    }
    Ok(Json(Value::Array(contacts)).into_response())
}

/// Graph's full contact plus the `favorite` flag the list uses; new contacts are never favorites.
fn new_contact(mut contact: Value) -> Value {
    if let Some(fields) = contact.as_object_mut() {
        fields.insert("favorite".into(), Value::Bool(false));
    }
    contact
}

pub async fn create(State(state): State<AppState>, body: Bytes) -> ApiResult {
    crate::contact_queries::forget_contacts();
    let contact = contact_changes(json_body(&body)?).ok_or(ApiError::BadRequest("Invalid new contact."))?;
    let created = state
        .graph
        .send(Method::POST, "/me/contacts", Some(&Value::Object(contact)))
        .await
        .map_err(|error| error.graph_as("Could not create the contact."))?;
    Ok((StatusCode::CREATED, no_store(new_contact(created))).into_response())
}

pub async fn remove(State(state): State<AppState>, Path(id): Path<String>) -> ApiResult {
    crate::contact_queries::forget_contacts();
    let path = contact_path(&id)?;
    // The scans would be left behind in OneDrive or the mailbox if the contact went first.
    card_scans::delete_all(&state.graph, &id).await;
    crate::contact_photos::delete_original(&state.graph, &id).await;
    crate::website_icons::delete_icon(&state.graph, &id).await;
    state
        .graph
        .send(Method::DELETE, &path, None)
        .await
        .map_err(|error| error.graph_as("Could not delete the contact."))?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// Creates a copy of a contact from every field the editor can write. Favorites, images, and card scans are not copied.
pub async fn duplicate(State(state): State<AppState>, Path(id): Path<String>) -> ApiResult {
    crate::contact_queries::forget_contacts();
    let original = state
        .graph
        .get(&contact_path(&id)?)
        .await
        .map_err(|error| error.graph_as("Could not load the contact to duplicate."))?;
    let copy: Map<String, Value> = original
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(field, value)| is_writable(field) && !value.is_null())
        .map(|(field, value)| (field.clone(), value.clone()))
        .collect();
    let created = state
        .graph
        .send(Method::POST, "/me/contacts", Some(&Value::Object(copy)))
        .await
        .map_err(|error| error.graph_as("Could not duplicate the contact."))?;
    Ok((StatusCode::CREATED, no_store(new_contact(created))).into_response())
}

fn is_writable(field: &str) -> bool {
    [TEXT_FIELDS, STRING_LIST_FIELDS, ADDRESS_FIELDS, SINGLE_EMAIL_FIELDS].iter().any(|fields| fields.contains(&field))
        || field == "birthday"
        || field == "emailAddresses"
}

pub async fn details(State(state): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let contact = state.graph.get(&contact_path(&id)?).await.map_err(|error| error.graph_as("Could not load the contact details."))?;
    Ok(no_store(contact))
}

pub async fn update(State(state): State<AppState>, Path(id): Path<String>, body: Bytes) -> ApiResult {
    crate::contact_queries::forget_contacts();
    let path = contact_path(&id)?;
    let changes = contact_changes(json_body(&body)?).ok_or(ApiError::BadRequest("Invalid contact update."))?;
    let saved = state
        .graph
        .send(Method::PATCH, &path, Some(&Value::Object(changes)))
        .await
        .map_err(|error| error.graph_as("Could not save the contact."))?;
    Ok(no_store(saved))
}

pub async fn set_favorite(State(state): State<AppState>, Path(id): Path<String>, body: Bytes) -> ApiResult {
    crate::contact_queries::forget_contacts();
    let favorite = match json_body(&body)? {
        Value::Object(fields) if fields.len() == 1 => fields.get("favorite").and_then(Value::as_bool),
        _ => None,
    }
    .ok_or(ApiError::BadRequest("Invalid favorite update."))?;
    let mut fields = Map::new();
    fields.insert("favorite".into(), Value::Bool(favorite));
    save_extension(&state.graph, &id, FAVORITE_EXTENSION, fields)
        .await
        .map_err(|error| error.graph_as("Could not update the favorite."))?;
    Ok(no_store(json!({ "favorite": favorite })))
}

/// Graph's ID for the open extension named `name` on a contact.
/// The id of the open extension that marks a contact as a favorite.
pub(crate) fn favorite_extension_id() -> String {
    extension_id(FAVORITE_EXTENSION)
}

pub(crate) fn extension_id(name: &str) -> String {
    format!("Microsoft.OutlookServices.OpenTypeExtension.{name}")
}

/// The URL path of a contact's open extension, which may not exist yet.
pub(crate) fn extension_path(contact_id: &str, name: &str) -> Result<String, ApiError> {
    Ok(format!("{}/extensions/{}", contact_path(contact_id)?, extension_id(name)))
}

/// Creates or updates the open extension `name` on a contact with `fields`.
pub(crate) async fn save_extension(graph: &Graph, contact_id: &str, name: &str, fields: Map<String, Value>) -> Result<(), ApiError> {
    let extensions_path = format!("{}/extensions", contact_path(contact_id)?);
    let extension_path = extension_path(contact_id, name)?;
    let mut extension = Map::new();
    extension.insert("@odata.type".into(), json!("#microsoft.graph.openTypeExtension"));
    extension.insert("extensionName".into(), json!(name));
    extension.extend(fields);
    let extension = Value::Object(extension);

    let mut result = graph.send(Method::PATCH, &extension_path, Some(&extension)).await;
    if result.as_ref().is_err_and(|error| error.is_graph_status(StatusCode::NOT_FOUND)) {
        result = graph.send(Method::POST, &extensions_path, Some(&extension)).await;
        // Another request may have created the extension in the meantime.
        if result.as_ref().is_err_and(|error| error.is_graph_status(StatusCode::CONFLICT)) {
            result = graph.send(Method::PATCH, &extension_path, Some(&extension)).await;
        }
    }
    result.map(|_| ())
}

/// Accepts only the contact fields the editor may change, each with the right shape. Returns `None` if anything
/// is unknown or malformed, or if there are no changes.
pub(crate) fn contact_changes(body: Value) -> Option<Map<String, Value>> {
    let Value::Object(input) = body else { return None };
    if input.is_empty() {
        return None;
    }
    let mut changes = Map::new();
    for (field, value) in input {
        let name = field.as_str();
        let valid = if TEXT_FIELDS.contains(&name) {
            (value.is_string() || value.is_null()).then_some(value)
        } else if name == "birthday" {
            match &value {
                Value::Null => Some(value),
                Value::String(date) if chrono::DateTime::parse_from_rfc3339(date).is_ok() => Some(value),
                _ => None,
            }
        } else if ADDRESS_FIELDS.contains(&name) {
            address(value)
        } else if SINGLE_EMAIL_FIELDS.contains(&name) {
            if value.is_null() { Some(value) } else { email(value) }
        } else if name == "emailAddresses" {
            match value {
                Value::Array(items) => items.into_iter().map(email).collect::<Option<Vec<_>>>().map(Value::Array),
                _ => None,
            }
        } else if STRING_LIST_FIELDS.contains(&name) {
            value.as_array().is_some_and(|items| items.iter().all(Value::is_string)).then_some(value)
        } else {
            None
        }?;
        changes.insert(field, valid);
    }
    Some(changes)
}

fn address(value: Value) -> Option<Value> {
    let fields = value.as_object()?;
    let complete = fields.len() == ADDRESS_PARTS.len()
        && ADDRESS_PARTS.iter().all(|part| fields.get(*part).is_some_and(Value::is_string));
    complete.then_some(value)
}

/// An email address needs a non-blank address, which is saved trimmed.
fn email(value: Value) -> Option<Value> {
    let fields = value.as_object()?;
    if fields.len() != 2 {
        return None;
    }
    let name = fields.get("name").filter(|name| name.is_string() || name.is_null())?.clone();
    let address = fields.get("address")?.as_str()?.trim();
    (!address.is_empty()).then(|| json!({ "name": name, "address": address }))
}
