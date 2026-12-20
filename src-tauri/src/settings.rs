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
        "tableThemeFamilyId": choice("tableThemeFamilyId", &["quartz", "balham", "material", "alpine"], "quartz"),
        "tableDensity": choice("tableDensity", &["compact", "comfortable", "spacious"], "compact"),
        "tableRowHeight": number("tableRowHeight", 24.0, 64.0, 34),
        "tableHeaderHeight": number("tableHeaderHeight", 24.0, 64.0, 32),
        "tableFontSize": number("tableFontSize", 10.0, 20.0, 13),
        "tableShowRowBorders": flag("tableShowRowBorders", true),
        "tableShowColumnBorders": flag("tableShowColumnBorders", false),
        "tableStripedRows": flag("tableStripedRows", false),
        "tableUseAccentColor": flag("tableUseAccentColor", false),
        "tableCustomColor": color("tableCustomColor", "#a88952"),
        "tableTemperature": temperature,
        // How New contact from card chooses a file: the app's own picker with thumbnails, or the system dialog.
        "cardFileDialog": choice("cardFileDialog", &["app", "system"], "app"),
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
    fn card_file_dialog_defaults_to_the_app_picker() {
        assert_eq!(defaults()["cardFileDialog"], "app");
        assert_eq!(settings_from(&json!({ "cardFileDialog": "system" }))["cardFileDialog"], "system");
        assert_eq!(settings_from(&json!({ "cardFileDialog": "zenity" }))["cardFileDialog"], "app");
    }
}
