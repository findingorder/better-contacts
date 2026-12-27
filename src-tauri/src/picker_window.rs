//! `/api/files/picker*`: the file picker in a window of its own, which can be moved and resized.
//!
//! The main window starts a session, and the desktop app opens the picker window for it (in browser mode, the page
//! opens it as a popup). The picker window reports the file chosen, and the main window, waiting on the session,
//! takes it from there. The pages talk only through this server, so it works the same with or without Tauri.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, UNIX_EPOCH};

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::IntoResponse;
use serde_json::{json, Map, Value};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use crate::system_theme;
use tokio::sync::watch;

use crate::files::{allowed, file_kind};
use crate::server::{json_body, no_store, ApiError, ApiResult, AppState};

/// A file chosen with the system dialog inside the picker window, up to this size.
pub const MAX_UPLOAD_BYTES: usize = 50_000_000;
/// How long the main window's request waits for a choice before asking again.
const WAIT: Duration = Duration::from_secs(25);
const WINDOW_LABEL_PREFIX: &str = "file-picker-";

#[derive(Clone)]
enum Outcome {
    Waiting,
    Picked(PathBuf),
    Uploaded { name: String, content_type: String, bytes: Arc<Vec<u8>> },
    Cancelled,
}

struct Session {
    outcome: watch::Sender<Outcome>,
    /// The main window's colors and font, so the picker window looks the same.
    theme: Value,
}

static SESSIONS: LazyLock<Mutex<HashMap<String, Session>>> = LazyLock::new(Default::default);

fn session_id() -> String {
    format!("{:032x}", rand::random::<u128>())
}

/// Records how a session ended, unless it already has.
fn finish(id: &str, outcome: Outcome) {
    if let Ok(sessions) = SESSIONS.lock() {
        if let Some(session) = sessions.get(id) {
            session.outcome.send_if_modified(|current| {
                let waiting = matches!(current, Outcome::Waiting);
                if waiting {
                    *current = outcome;
                }
                waiting
            });
        }
    }
}

fn close_window(state: &AppState, id: &str) {
    if let Some(window) = state.app.as_ref().and_then(|app| app.get_webview_window(&format!("{WINDOW_LABEL_PREFIX}{id}"))) {
        let _ = window.close();
    }
}

/// Only the colors and font the picker uses, as CSS custom properties and a few plain properties.
fn theme_from(candidate: &Value) -> Value {
    let theme: Map<String, Value> = candidate
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(name, value)| {
            let custom = name.strip_prefix("--").is_some_and(|rest| !rest.is_empty() && rest.chars().all(|c| c.is_ascii_lowercase() || c == '-'));
            (custom || ["font-family", "color-scheme"].contains(&name.as_str()))
                && value.as_str().is_some_and(|value| value.len() <= 200 && !value.contains(['<', '>', ';', '{', '}']))
        })
        .take(40)
        .map(|(name, value)| (name.clone(), value.clone()))
        .collect();
    theme.into()
}

/// Starts a session and, in the desktop app, opens the picker window for it. Any earlier picker is closed.
pub async fn start(State(state): State<AppState>, body: Bytes) -> ApiResult {
    let request = json_body(&body)?;
    let id = session_id();
    let (earlier, theme): (Vec<String>, Value) = {
        let mut sessions = SESSIONS.lock().map_err(|_| ApiError::Internal("The picker sessions are unavailable.".into()))?;
        let earlier = sessions.keys().cloned().collect();
        for session in sessions.values() {
            session.outcome.send_if_modified(|current| {
                let waiting = matches!(current, Outcome::Waiting);
                if waiting {
                    *current = Outcome::Cancelled;
                }
                waiting
            });
        }
        sessions.retain(|_, session| matches!(*session.outcome.borrow(), Outcome::Uploaded { .. }));
        let (outcome, _) = watch::channel(Outcome::Waiting);
        let theme = theme_from(&request["theme"]);
        sessions.insert(id.clone(), Session { outcome, theme: theme.clone() });
        (earlier, theme)
    };
    for earlier in earlier {
        close_window(&state, &earlier);
    }
    let opened = match &state.app {
        Some(app) => open_window(app, &id, &theme).is_ok(),
        None => false,
    };
    Ok(no_store(json!({ "id": id, "opened": opened })))
}

/// The light or dark mode and background the picker window opens with: the main window's own, which it sent with
/// its theme, so the window is not white while the page loads. The system's mode when the theme does not say.
fn window_look(theme: &Value) -> (tauri::Theme, tauri::window::Color) {
    let dark = match theme["color-scheme"].as_str().map(str::trim) {
        Some("dark") => true,
        Some("light") => false,
        _ => system_theme::prefers_dark(),
    };
    let (mode, fallback) = system_theme::look(dark);
    (mode, theme["--fo-editor"].as_str().and_then(system_theme::parse_hex).unwrap_or(fallback))
}

fn open_window(app: &tauri::AppHandle, id: &str, theme: &Value) -> tauri::Result<()> {
    let main = app.get_webview_window("main").ok_or(tauri::Error::WindowNotFound)?;
    // The same address as the main window, so the page comes from the same place in development and release.
    let mut url = main.url()?;
    url.set_query(Some(&format!("file-picker={id}")));
    url.set_fragment(None);
    let label = format!("{WINDOW_LABEL_PREFIX}{id}");
    let (mode, background) = window_look(theme);
    let make = || {
        WebviewWindowBuilder::new(app, &label, WebviewUrl::External(url.clone()))
            .title("Choose a business card")
            .theme(Some(mode))
            .background_color(background)
            .inner_size(1040.0, 720.0)
            .min_inner_size(560.0, 400.0)
            .resizable(true)
            .center()
    };
    // Kept above the main window, and minimized with it, where the platform allows.
    let builder = make().parent(&main).unwrap_or_else(|_| make());
    let window = builder.build()?;
    if let Ok(data_dir) = app.path().app_data_dir() {
        let _ = window.set_zoom(crate::zoom::saved(&data_dir));
    }
    let id = id.to_string();
    // Closing the window with its title bar button is the same as Cancel.
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            finish(&id, Outcome::Cancelled);
        }
    });
    Ok(())
}

/// The picker window's session: the theme to show it in.
pub async fn session(Path(id): Path<String>) -> ApiResult {
    let sessions = SESSIONS.lock().map_err(|_| ApiError::Internal("The picker sessions are unavailable.".into()))?;
    let session = sessions.get(&id).ok_or(ApiError::Failed(StatusCode::NOT_FOUND, "This file picker has been closed."))?;
    Ok(no_store(json!({ "theme": session.theme })))
}

/// The picker window reports a file chosen (`{ "path": … }`) or Cancel (`{ "path": null }`). Plain text is accepted
/// too, for the beacon a closing page sends.
pub async fn report(State(state): State<AppState>, Path(id): Path<String>, body: Bytes) -> ApiResult {
    let request = json_body(&body)?;
    let outcome = match request["path"].as_str() {
        Some(path) => {
            let (path, _) = allowed(path)?;
            file_kind(&path).ok_or(ApiError::BadRequest("Only PDFs and JPEG, PNG, or WebP images can be opened."))?;
            Outcome::Picked(path)
        }
        None => Outcome::Cancelled,
    };
    finish(&id, outcome);
    close_window(&state, &id);
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// A file the picker window chose with the system dialog, sent as the body with its name in `X-File-Name`.
pub async fn upload(State(state): State<AppState>, Path(id): Path<String>, headers: HeaderMap, body: Bytes) -> ApiResult {
    let name = headers
        .get("x-file-name")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| urlencoding::decode(value).ok())
        .map(|name| name.chars().filter(|c| !c.is_control() && !['/', '\\'].contains(c)).take(255).collect::<String>())
        .filter(|name| !name.is_empty())
        .ok_or(ApiError::BadRequest("The file needs a name."))?;
    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .filter(|value| ["application/pdf", "image/jpeg", "image/png", "image/webp"].contains(value))
        .ok_or(ApiError::BadRequest("Only PDFs and JPEG, PNG, or WebP images can be opened."))?
        .to_string();
    finish(&id, Outcome::Uploaded { name, content_type, bytes: Arc::new(body.to_vec()) });
    close_window(&state, &id);
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// The main window waits here for the picker's outcome; `waiting` means ask again.
pub async fn outcome(Path(id): Path<String>) -> ApiResult {
    let mut receiver = {
        let sessions = SESSIONS.lock().map_err(|_| ApiError::Internal("The picker sessions are unavailable.".into()))?;
        sessions.get(&id).ok_or(ApiError::Failed(StatusCode::NOT_FOUND, "This file picker has been closed."))?.outcome.subscribe()
    };
    let outcome = match tokio::time::timeout(WAIT, receiver.wait_for(|outcome| !matches!(outcome, Outcome::Waiting))).await {
        Ok(Ok(outcome)) => outcome.clone(),
        Ok(Err(_)) => Outcome::Cancelled,
        Err(_) => return Ok(no_store(json!({ "status": "waiting" }))),
    };
    let answer = match outcome {
        Outcome::Waiting => json!({ "status": "waiting" }),
        Outcome::Cancelled => json!({ "status": "cancelled" }),
        Outcome::Picked(path) => {
            let metadata = std::fs::metadata(&path).ok();
            let modified = metadata
                .as_ref()
                .and_then(|metadata| metadata.modified().ok()?.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |time| time.as_millis() as u64);
            let name = path.file_name().and_then(|name| name.to_str()).unwrap_or("card");
            json!({ "status": "picked", "entry": {
                "kind": if file_kind(&path) == Some(crate::files::Kind::Pdf) { "pdf" } else { "image" },
                "name": name, "path": path.to_str(), "modified": modified, "size": metadata.map_or(0, |metadata| metadata.len()),
            } })
        }
        Outcome::Uploaded { name, .. } => json!({ "status": "uploaded", "name": name }),
    };
    // A chosen file's session is kept until its upload is collected; any other ends here.
    if let Ok(mut sessions) = SESSIONS.lock() {
        if answer["status"] != "uploaded" && answer["status"] != "waiting" {
            sessions.remove(&id);
        }
    }
    Ok(no_store(answer))
}

/// The file chosen with the system dialog in the picker window. The session ends once it is collected.
pub async fn uploaded(Path(id): Path<String>) -> ApiResult {
    let session = SESSIONS.lock().ok().and_then(|mut sessions| sessions.remove(&id));
    let outcome = session.map(|session| session.outcome.borrow().clone());
    let Some(Outcome::Uploaded { content_type, bytes, .. }) = outcome else {
        return Err(ApiError::Failed(StatusCode::NOT_FOUND, "There is no file from this picker."));
    };
    Ok(([(header::CONTENT_TYPE, content_type), (header::CACHE_CONTROL, "no-store".into())], bytes.to_vec()).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn theme_keeps_only_safe_style_values() {
        let theme = theme_from(&json!({
            "--fo-accent": "#dfc269", "font-family": "Manrope, sans-serif", "color-scheme": "dark",
            "--fo-text": "red; background: url(x)", "color": "red", "--Fo-Upper": "#fff", "--fo-editor": 3,
        }));
        assert_eq!(theme, json!({ "--fo-accent": "#dfc269", "font-family": "Manrope, sans-serif", "color-scheme": "dark" }));
    }

    #[tokio::test]
    async fn closing_the_picker_cancels_its_session() {
        let id = session_id();
        let (outcome, _) = watch::channel(Outcome::Waiting);
        SESSIONS.lock().unwrap().insert(id.clone(), Session { outcome, theme: json!({}) });
        finish(&id, Outcome::Cancelled);
        finish(&id, Outcome::Picked("/somewhere".into()));
        let answer = outcome_json(&id).await;
        assert_eq!(answer["status"], "cancelled");
        assert!(!SESSIONS.lock().unwrap().contains_key(&id));
    }

    async fn outcome_json(id: &str) -> Value {
        let response = outcome(Path(id.to_string())).await.ok().unwrap();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
        serde_json::from_slice(&bytes).unwrap()
    }
}
