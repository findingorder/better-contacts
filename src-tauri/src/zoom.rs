//! `/api/zoom`: makes the whole app bigger or smaller, as Ctrl (Command on a Mac) with plus, minus or zero does in a
//! browser. The page catches the keys and asks here; the level applies to every window of the app and is kept in the
//! data folder, so the app opens at it next time. In browser mode the browser zooms by itself, and this is not used.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use axum::extract::State;
use serde_json::{json, Value};
use tauri::Manager;

use crate::server::{json_body, no_store, ApiError, ApiResult, AppState};

/// The levels a step moves between, the same as most browsers'.
const LEVELS: [f64; 15] = [0.3, 0.5, 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0, 4.0];
const FILE: &str = "zoom.json";

/// The level now in use, once it has been read or changed.
static CURRENT: Mutex<Option<f64>> = Mutex::new(None);

fn file(data_dir: &Path) -> PathBuf {
    data_dir.join(FILE)
}

/// The level kept from last time, or 100%.
pub fn saved(data_dir: &Path) -> f64 {
    let mut current = CURRENT.lock().unwrap_or_else(|error| error.into_inner());
    if let Some(level) = *current {
        return level;
    }
    let level = std::fs::read(file(data_dir))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .and_then(|value| value["zoom"].as_f64())
        .filter(|level| (LEVELS[0]..=LEVELS[LEVELS.len() - 1]).contains(level))
        .unwrap_or(1.0);
    *current = Some(level);
    level
}

/// The next level up or down from `level`, which need not be one of the steps.
fn stepped(level: f64, step: &str) -> Option<f64> {
    match step {
        "in" => Some(LEVELS.iter().copied().find(|next| *next > level + 0.001).unwrap_or(LEVELS[LEVELS.len() - 1])),
        "out" => Some(LEVELS.iter().rev().copied().find(|next| *next < level - 0.001).unwrap_or(LEVELS[0])),
        "reset" => Some(1.0),
        _ => None,
    }
}

/// Zooms every open window of the app to `level`.
pub fn apply(app: &tauri::AppHandle, level: f64) {
    for window in app.webview_windows().values() {
        let _ = window.set_zoom(level);
    }
}

/// `POST /api/zoom` with `{"step": "in" | "out" | "reset"}`: answers `{"zoom": level}`.
pub async fn change(State(state): State<AppState>, body: axum::body::Bytes) -> ApiResult {
    let Some(app) = &state.app else {
        return Err(ApiError::BadRequest("The browser zooms the page itself."));
    };
    let body = json_body(&body)?;
    let data_dir = app.path().app_data_dir().map_err(|error| ApiError::Internal(error.to_string()))?;
    let level = stepped(saved(&data_dir), body["step"].as_str().unwrap_or_default())
        .ok_or(ApiError::BadRequest("Zoom in, out, or back to 100%."))?;
    *CURRENT.lock().unwrap_or_else(|error| error.into_inner()) = Some(level);
    apply(app, level);
    let bytes = serde_json::to_vec(&json!({ "zoom": level })).map_err(|error| ApiError::Internal(error.to_string()))?;
    if let Err(error) = std::fs::create_dir_all(&data_dir).and_then(|()| std::fs::write(file(&data_dir), bytes)) {
        eprintln!("Could not keep the zoom level: {error}");
    }
    Ok(no_store(json!({ "zoom": level })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steps_between_the_levels() {
        assert_eq!(stepped(1.0, "in"), Some(1.1));
        assert_eq!(stepped(1.0, "out"), Some(0.9));
        assert_eq!(stepped(1.05, "in"), Some(1.1));
        assert_eq!(stepped(1.05, "out"), Some(1.0));
        assert_eq!(stepped(4.0, "in"), Some(4.0));
        assert_eq!(stepped(0.3, "out"), Some(0.3));
        assert_eq!(stepped(2.5, "reset"), Some(1.0));
        assert_eq!(stepped(1.0, "sideways"), None);
    }
}
