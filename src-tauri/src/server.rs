//! The local HTTP server the window talks to: the same `/auth/*` and `/api/*` endpoints the React client has always
//! used, plus the bundled client files. It listens on the loopback interface only.

use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, State};
use axum::http::{header, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{middleware, Json, Router};
use serde_json::{json, Value};
use tauri::AppHandle;

use crate::auth::{self, Auth};
use crate::graph::Graph;
use crate::llm::{self, Llm};
use crate::{card_reader, card_scans, company_logos, contact_photos, contacts, files, folder_icons, picker_window, settings, thumbnails};

#[derive(Clone)]
pub struct AppState {
    /// Serves the client bundled into the desktop app. `None` in browser mode, where Vite serves the client.
    pub app: Option<AppHandle>,
    pub auth: Arc<Auth>,
    pub graph: Graph,
    /// The user's own Claude or ChatGPT account.
    pub llm: Arc<Llm>,
}

#[derive(Debug)]
pub enum ApiError {
    NotSignedIn,
    BadRequest(&'static str),
    /// Microsoft Graph answered with an error status.
    Graph { status: StatusCode, body: String },
    /// A Graph failure reported to the client with a specific status and message.
    Failed(StatusCode, &'static str),
    /// A language model provider failed, with a message for the user.
    Upstream(StatusCode, String),
    Internal(String),
}

impl ApiError {
    /// Reports a Graph error with Graph's own status and a friendly message, as the contact endpoints do.
    pub fn graph_as(self, message: &'static str) -> Self {
        match self {
            ApiError::Graph { status, .. } if status == StatusCode::UNAUTHORIZED => ApiError::NotSignedIn,
            ApiError::Graph { status, .. } => ApiError::Failed(status, message),
            other => other,
        }
    }

    /// The error in words for the user, where it is reported inside a reply rather than as a response.
    pub fn message(&self) -> String {
        match self {
            ApiError::NotSignedIn => "You are signed out. Sign in again.".into(),
            ApiError::Graph { status, .. } if *status == StatusCode::UNAUTHORIZED => "You are signed out. Sign in again.".into(),
            ApiError::Graph { status, .. } => format!("Outlook answered with an error ({status})."),
            ApiError::BadRequest(message) | ApiError::Failed(_, message) => message.to_string(),
            ApiError::Upstream(_, message) | ApiError::Internal(message) => message.clone(),
        }
    }

        pub fn is_graph_status(&self, expected: StatusCode) -> bool {
        matches!(self, ApiError::Graph { status, .. } if *status == expected)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            ApiError::NotSignedIn => (StatusCode::UNAUTHORIZED, "Not signed in".to_string()),
            ApiError::Graph { status, .. } if status == StatusCode::UNAUTHORIZED => {
                (StatusCode::UNAUTHORIZED, "Not signed in".to_string())
            }
            ApiError::Graph { status, body } => {
                eprintln!("Graph API error {status}: {body}");
                (StatusCode::INTERNAL_SERVER_ERROR, format!("Graph API error {status}: {body}"))
            }
            ApiError::BadRequest(message) => (StatusCode::BAD_REQUEST, message.to_string()),
            ApiError::Failed(status, message) => (status, message.to_string()),
            ApiError::Upstream(status, message) => (status, message),
            ApiError::Internal(message) => {
                eprintln!("{message}");
                (StatusCode::INTERNAL_SERVER_ERROR, message)
            }
        };
        (status, Json(json!({ "error": message }))).into_response()
    }
}

pub type ApiResult = Result<Response, ApiError>;

pub fn json_body(body: &Bytes) -> Result<Value, ApiError> {
    if body.is_empty() {
        return Ok(Value::Object(Default::default()));
    }
    serde_json::from_slice(body).map_err(|_| ApiError::BadRequest("The request body is not valid JSON."))
}

pub fn no_store(value: Value) -> Response {
    ([(header::CACHE_CONTROL, "no-store")], Json(value)).into_response()
}

async fn me(State(state): State<AppState>) -> ApiResult {
    Ok(Json(state.graph.get("/me").await?).into_response())
}

/// Serves the client bundled into the app. Tauri falls back to `index.html` for client-side routes.
async fn client_files(State(state): State<AppState>, method: Method, uri: Uri) -> Response {
    let path = uri.path();
    if (method != Method::GET && method != Method::HEAD) || path.starts_with("/api/") || path.starts_with("/auth/") {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "Not found" }))).into_response();
    }
    let Some(app) = &state.app else {
        return StatusCode::NOT_FOUND.into_response();
    };
    match app.asset_resolver().get(path.to_string()) {
        Some(asset) => ([(header::CONTENT_TYPE, asset.mime_type().to_string())], asset.bytes).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

/// Whether the page is shown in the desktop app, which can open windows of its own, or in a browser, and the app's version.
async fn app_info(State(state): State<AppState>) -> Response {
    no_store(json!({ "desktop": state.app.is_some(), "version": env!("CARGO_PKG_VERSION") }))
}

pub async fn serve(listener: tokio::net::TcpListener, state: AppState) -> std::io::Result<()> {
    let router = Router::new()
        .route("/auth/login", get(auth::login))
        .route("/auth/callback", get(auth::callback))
        .route("/auth/status", get(auth::status))
        .route("/auth/logout", post(auth::logout))
        .route("/api/me", get(me))
        .route("/api/app", get(app_info))
        .route("/api/zoom", post(crate::zoom::change).layer(middleware::from_fn(files::only_this_app)))
        .route("/api/contacts", get(contacts::list).post(contacts::create))
        .route("/api/contacts/{id}", get(contacts::details).patch(contacts::update).delete(contacts::remove))
        .route("/api/contacts/{id}/duplicate", post(contacts::duplicate))
        .route("/api/contacts/{id}/website-icon", get(crate::website_icons::icon).post(crate::website_icons::refresh))
        .route("/api/contacts/{id}/website-icon/image", post(crate::website_icons::as_image))
        .route("/api/contacts/{id}/favorite", put(contacts::set_favorite))
        .route(
            "/api/contacts/{id}/photo",
            get(contact_photos::photo)
                .put(contact_photos::save)
                .delete(contact_photos::remove)
                .layer(DefaultBodyLimit::max(contact_photos::MAX_PHOTO_BYTES + 1)),
        )
        // Fetches from other services on the page's behalf, so only this app's own pages may ask.
        .route("/api/contacts/{id}/photo/source", get(contact_photos::source))
        .route("/api/contacts/{id}/photo/linkedin", post(contact_photos::use_linkedin_picture))
        .route(
            "/api/contacts/{id}/photo/original",
            get(contact_photos::original).put(contact_photos::save_original).layer(DefaultBodyLimit::max(contact_photos::MAX_ORIGINAL_BYTES + 1)),
        )
        .route("/api/photos/lookup", get(contact_photos::lookup).layer(middleware::from_fn(files::only_this_app)))
        .route("/api/photos/notable", get(crate::wikipedia_photos::notable_photo).layer(middleware::from_fn(files::only_this_app)))
        .route("/api/photos/web", get(crate::web_photos::web_photo).layer(middleware::from_fn(files::only_this_app)))
        .route(
            "/api/clipboard/image",
            get(crate::clipboard::clipboard_image)
                .post(crate::clipboard::copy_image)
                .layer(DefaultBodyLimit::max(crate::clipboard::MAX_COPY_BYTES))
                .layer(middleware::from_fn(files::only_this_app)),
        )
        .route("/api/photos/logos", get(crate::logo_images::logo_images).layer(middleware::from_fn(files::only_this_app)))
        .route("/api/photos/logo", get(company_logos::logo).layer(middleware::from_fn(files::only_this_app)))
        .route("/api/photos/drawn-logos", get(company_logos::drawn_logos).layer(middleware::from_fn(files::only_this_app)))
        .route("/api/photos/open-source", post(contact_photos::open_source_page).layer(middleware::from_fn(files::only_this_app)))
        .route(
            "/api/contacts/{id}/scans",
            get(card_scans::list).post(card_scans::add).layer(DefaultBodyLimit::max(card_scans::MAX_SCAN_BYTES + 1)),
        )
        .route("/api/contacts/{id}/scans/{scan_id}", get(card_scans::image).delete(card_scans::remove))
        .route("/api/contacts/{id}/scans/{scan_id}/thumbnail", get(card_scans::thumbnail))
        .route("/api/settings", get(settings::load).put(settings::save))
        .route("/api/llm", get(llm::load).put(llm::save))
        .route("/api/llm/models", get(llm::models))
        .route("/api/llm/chat", post(llm::chat))
        .route("/api/llm/chat/stream", post(llm::chat_stream).layer(DefaultBodyLimit::max(llm::MAX_CHAT_REQUEST_BYTES)))
        .route(
            "/api/llm/read-card",
            post(card_reader::read_card).layer(DefaultBodyLimit::max(card_reader::MAX_REQUEST_BYTES)),
        )
        .nest(
            "/api/files",
            Router::new()
                .route("/places", get(files::places))
                .route("/list", get(files::list))
                .route("/content", get(files::content))
                .route("/thumbnail", get(thumbnails::thumbnail))
                .route("/icon", get(folder_icons::icon))
                .route("/picker", post(picker_window::start))
                .route("/picker/{id}", get(picker_window::session))
                .route("/picker/{id}/outcome", get(picker_window::outcome).post(picker_window::report))
                .route(
                    "/picker/{id}/upload",
                    get(picker_window::uploaded)
                        .post(picker_window::upload)
                        .layer(DefaultBodyLimit::max(picker_window::MAX_UPLOAD_BYTES)),
                )
                .layer(middleware::from_fn(files::only_this_app)),
        )
        .fallback(client_files)
        .with_state(state);
    axum::serve(listener, router).await
}
