//! `/api/settings`: appearance and other preferences, stored in an open extension on the user's Microsoft account so they
//! follow the user between computers.

use axum::body::Bytes;
use axum::extract::State;
use axum::http::{Method, StatusCode};
use axum::response::IntoResponse;
use axum::Json;
use serde_json::{json, Map, Value};

use crate::server::{json_body, ApiResult, AppState};

const EXTENSION_NAME: &str = "com.bettercontacts.settings";
/// The longest Find Image prompt kept, the same as the client's limit.
const MAX_PROMPT_CHARS: usize = 2000;
/// The fields shown on a card until the user chooses, the same as the client's default (client/src/cardFields.ts).
const DEFAULT_CARD_FIELDS: &str = "jobTitle,company,email,phone,address";
/// Longer than every card field's id together.
const MAX_CARD_FIELDS_CHARS: usize = 1000;

fn defaults() -> Value {
    settings_from(&Value::Null)
}

fn is_hex_color(value: &str) -> bool {
    value.len() == 7 && value.starts_with('#') && value[1..].chars().all(|c| c.is_ascii_hexdigit())
}

/// Keeps every known setting that is valid and replaces anything missing or invalid with its default.
fn settings_from(candidate: &Value) -> Value {
    let text = |key: &str| candidate.get(key).and_then(Value::as_str);
    let color = |key: &str, fallback: &str| text(key).filter(|value| is_hex_color(value)).unwrap_or(fallback).to_string();
    let choice = |key: &str, options: &[&str], fallback: &str| {
        text(key).filter(|value| options.contains(value)).unwrap_or(fallback).to_string()
    };
    let number = |key: &str, minimum: f64, maximum: f64, fallback: i64| {
        candidate
            .get(key)
            .and_then(Value::as_f64)
            .filter(|value| value.is_finite())
            .map(|value| value.round().clamp(minimum, maximum) as i64)
            .unwrap_or(fallback)
    };
    let flag = |key: &str, fallback: bool| candidate.get(key).and_then(Value::as_bool).unwrap_or(fallback);
    let temperature = text("tableTemperature")
        .filter(|value| ["warm", "cool"].contains(value))
        .unwrap_or(if text("tableThemeFamilyId") == Some("alpine") { "cool" } else { "warm" });

    json!({
        "accentColor": color("accentColor", "#dfc269"),
        "leftSidebarWidth": number("leftSidebarWidth", 180.0, 440.0, 228),
        // The text size used throughout the app. It replaced the table's own font size, which it starts from.
        "fontSize": number("fontSize", 10.0, 20.0, number("tableFontSize", 10.0, 20.0, 13)),
        "tableThemeFamilyId": choice("tableThemeFamilyId", &["quartz", "balham", "material", "alpine"], "quartz"),
        "tableDensity": choice("tableDensity", &["compact", "comfortable", "spacious"], "compact"),
        "tableRowHeight": number("tableRowHeight", 24.0, 64.0, 34),
        "tableHeaderHeight": number("tableHeaderHeight", 24.0, 64.0, 32),
        "tableShowRowBorders": flag("tableShowRowBorders", true),
        "tableShowColumnBorders": flag("tableShowColumnBorders", false),
        "tableStripedRows": flag("tableStripedRows", false),
        "tableUseAccentColor": flag("tableUseAccentColor", false),
        "tableCustomColor": color("tableCustomColor", "#a88952"),
        "tableTemperature": temperature,
        // How New Contact from Card chooses a file: the app's own picker with thumbnails, or the system dialog.
        "cardFileDialog": choice("cardFileDialog", &["app", "system"], "app"),
        // How phone numbers are shown (client/src/phoneNumbers.ts); "stored" leaves them as Outlook has them.
        "phoneFormatUs": choice("phoneFormatUs", &["stored", "parentheses", "dashes", "dots", "spaces", "plusDashes", "plusSpaces"], "stored"),
        "phoneFormatInternational": choice("phoneFormatInternational", &["stored", "spaces", "dashes", "dots", "compact"], "stored"),
        // Where an image is looked up for a contact without one.
        "photoLookupGravatar": flag("photoLookupGravatar", true),
        "photoLookupGitHub": flag("photoLookupGitHub", true),
        // The image of a notable person on Wikipedia, found by name and matched by company.
        "photoLookupWikipedia": flag("photoLookupWikipedia", true),
        // For a contact with a company but no image of their own: the company's logo, from its website.
        "photoLookupLogo": flag("photoLookupLogo", true),
        // Find Image may ask the AI agent for the website of a company the contact has no web address for.
        "photoLookupAi": flag("photoLookupAi", true),
        // The contact view last open: the list or the cards.
        "contactView": choice("contactView", &["list", "cards"], "list"),
        // The user's own wording of Ask {agent} to Find Image (client/src/askPrompts.ts); empty for the default.
        "findImagePrompt": text("findImagePrompt").filter(|prompt| prompt.chars().count() <= MAX_PROMPT_CHARS).unwrap_or(""),
        // The fields shown on each card, by their ids in client/src/cardFields.ts, joined by commas; empty for only the
        // name. Text rather than a list, so it is saved as the other settings are.
        "cardFields": text("cardFields")
            .filter(|fields| fields.len() <= MAX_CARD_FIELDS_CHARS && fields.chars().all(|c| c.is_ascii_alphanumeric() || c == ','))
            .unwrap_or(DEFAULT_CARD_FIELDS),
    })
}

pub async fn load(State(state): State<AppState>) -> ApiResult {
    match state.graph.get(&format!("/me/extensions/{EXTENSION_NAME}")).await {
        Ok(saved) => Ok(Json(settings_from(&saved)).into_response()),
        Err(error) if error.is_graph_status(StatusCode::NOT_FOUND) => Ok(Json(defaults()).into_response()),
        Err(error) => Err(error),
    }
}

pub async fn save(State(state): State<AppState>, body: Bytes) -> ApiResult {
    let settings = settings_from(&json_body(&body)?);
    let graph = &state.graph;
    let updated = graph.send(Method::PATCH, &format!("/me/extensions/{EXTENSION_NAME}"), Some(&settings)).await;
    match updated {
        Err(error) if error.is_graph_status(StatusCode::NOT_FOUND) => {
            let mut extension = Map::new();
            extension.insert("@odata.type".into(), json!("microsoft.graph.openTypeExtension"));
            extension.insert("extensionName".into(), json!(EXTENSION_NAME));
            extension.extend(settings.as_object().cloned().unwrap_or_default());
            graph.send(Method::POST, "/me/extensions", Some(&Value::Object(extension))).await?;
        }
        other => {
            other?;
        }
    }
    Ok(Json(settings).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remembers_the_contact_view() {
        assert_eq!(defaults()["contactView"], "list");
        assert_eq!(settings_from(&json!({ "contactView": "cards" }))["contactView"], "cards");
        assert_eq!(settings_from(&json!({ "contactView": "settings" }))["contactView"], "list");
    }

    #[test]
    fn keeps_the_chosen_card_fields() {
        assert_eq!(defaults()["cardFields"], DEFAULT_CARD_FIELDS);
        assert_eq!(settings_from(&json!({ "cardFields": "company,notes" }))["cardFields"], "company,notes");
        assert_eq!(settings_from(&json!({ "cardFields": "" }))["cardFields"], "");
        assert_eq!(settings_from(&json!({ "cardFields": "<b>" }))["cardFields"], DEFAULT_CARD_FIELDS);
    }

    #[test]
    fn font_size_starts_from_the_old_table_font_size() {
        assert_eq!(defaults()["fontSize"], 13);
        assert_eq!(settings_from(&json!({ "tableFontSize": 15 }))["fontSize"], 15);
        assert_eq!(settings_from(&json!({ "tableFontSize": 15, "fontSize": 11 }))["fontSize"], 11);
        assert_eq!(settings_from(&json!({ "fontSize": 40 }))["fontSize"], 20);
    }

    #[test]
    fn phone_formats_default_to_the_stored_number() {
        assert_eq!(defaults()["phoneFormatUs"], "stored");
        assert_eq!(settings_from(&json!({ "phoneFormatUs": "dots" }))["phoneFormatUs"], "dots");
        assert_eq!(settings_from(&json!({ "phoneFormatInternational": "parentheses" }))["phoneFormatInternational"], "stored");
    }

    #[test]
    fn card_file_dialog_defaults_to_the_app_picker() {
        assert_eq!(defaults()["cardFileDialog"], "app");
        assert_eq!(settings_from(&json!({ "cardFileDialog": "system" }))["cardFileDialog"], "system");
        assert_eq!(settings_from(&json!({ "cardFileDialog": "zenity" }))["cardFileDialog"], "app");
    }
}
