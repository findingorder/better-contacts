//! The local HTTP server the window talks to: the same `/auth/*` and `/api/*` endpoints the React client has always
//! used, plus the bundled client files. It listens on the loopback interface only.

use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Request, State};
use axum::http::{header, HeaderMap, Method, StatusCode, Uri};
use axum::middleware::Next;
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

fn is_loopback_host(host: &str) -> bool {
    let name = host.rsplit_once(':').map_or(host, |(name, port)| if port.parse::<u16>().is_ok() { name } else { host });
    matches!(name, "localhost" | "127.0.0.1" | "[::1]")
}

fn has_loopback_host(headers: &HeaderMap) -> bool {
    headers.get(header::HOST).and_then(|host| host.to_str().ok()).is_some_and(is_loopback_host)
}

/// Whether the app's own pages sent the request. The Origin and Sec-Fetch-Site checks catch other sites' pages,
/// including their `<img>` tags and forms; the Host check catches DNS rebinding.
fn is_from_this_app(headers: &HeaderMap) -> bool {
    let text = |name: &str| headers.get(name).map(|value| value.to_str().unwrap_or("unreadable"));
    has_loopback_host(headers)
        && text("origin").is_none_or(|origin| origin.strip_prefix("http://").is_some_and(is_loopback_host))
        && text("sec-fetch-site").is_none_or(|site| site == "same-origin" || site == "none")
}

fn refused() -> Response {
    (StatusCode::FORBIDDEN, Json(json!({ "error": "Only Better Contacts can use this address." }))).into_response()
}

/// Stops DNS rebinding: a web site whose name points at this machine.
async fn only_loopback_host(request: Request, next: Next) -> Response {
    if has_loopback_host(request.headers()) { next.run(request).await } else { refused() }
}

/// Lets through only requests from the app's own pages.
async fn only_this_app(request: Request, next: Next) -> Response {
    if is_from_this_app(request.headers()) { next.run(request).await } else { refused() }
}

fn router(state: AppState) -> Router {
    // Everything here answers only the app's own pages, new routes included.
    let guarded = Router::new()
        .route("/auth/status", get(auth::status))
        .route("/auth/logout", post(auth::logout))
        .route("/api/me", get(me))
        .route("/api/app", get(app_info))
        .route("/api/zoom", post(crate::zoom::change))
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
        .route("/api/contacts/{id}/photo/source", get(contact_photos::source))
        .route("/api/contacts/{id}/photo/linkedin", post(contact_photos::use_linkedin_picture))
        .route(
            "/api/contacts/{id}/photo/original",
            get(contact_photos::original).put(contact_photos::save_original).layer(DefaultBodyLimit::max(contact_photos::MAX_ORIGINAL_BYTES + 1)),
        )
        .route("/api/photos/lookup", get(contact_photos::lookup))
        .route("/api/photos/notable", get(crate::wikipedia_photos::notable_photo))
        .route("/api/photos/web", get(crate::web_photos::web_photo))
        .route(
            "/api/clipboard/image",
            get(crate::clipboard::clipboard_image)
                .post(crate::clipboard::copy_image)
                .layer(DefaultBodyLimit::max(crate::clipboard::MAX_COPY_BYTES)),
        )
        .route("/api/photos/logos", get(crate::logo_images::logo_images))
        .route("/api/photos/logo", get(company_logos::logo))
        .route("/api/photos/drawn-logos", get(company_logos::drawn_logos))
        .route("/api/photos/open-source", post(contact_photos::open_source_page))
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
                ),
        )
        .layer(middleware::from_fn(only_this_app));

    // Microsoft's sign-in page sends the browser back here, so these are reached from another site. The callback takes
    // only a sign-in this app started (its `state`).
    Router::new()
        .route("/auth/login", get(auth::login))
        .route("/auth/callback", get(auth::callback))
        .fallback(client_files)
        .merge(guarded)
        .layer(middleware::from_fn(only_loopback_host))
        .with_state(state)
}

pub async fn serve(listener: tokio::net::TcpListener, state: AppState) -> std::io::Result<()> {
    axum::serve(listener, router(state)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_loopback_hosts() {
        for host in ["localhost:5173", "127.0.0.1:3001", "localhost", "[::1]:3001"] {
            assert!(is_loopback_host(host), "{host}");
        }
        for host in ["evil.example:3001", "localhost.evil.example"] {
            assert!(!is_loopback_host(host), "{host}");
        }
    }

    /// A signed-out server on a free port, with a data folder that doesn't exist; its address.
    async fn start() -> String {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let data_dir = std::env::temp_dir().join(format!("better-contacts-test-{}-{port}", std::process::id()));
        let http = reqwest::Client::new();
        let auth = Arc::new(Auth::new(data_dir.clone(), port, http.clone()));
        let llm = Arc::new(Llm::new(data_dir, http.clone()));
        tokio::spawn(serve(listener, AppState { app: None, graph: Graph::new(http, auth.clone()), auth, llm }));
        format!("http://localhost:{port}")
    }

    const GUARDED: [(&str, &str); 12] = [
        ("GET", "/api/contacts"),
        ("POST", "/api/contacts"),
        ("DELETE", "/api/contacts/1"),
        ("GET", "/api/contacts/1/photo"),
        ("GET", "/api/contacts/1/scans"),
        ("GET", "/api/me"),
        ("GET", "/api/settings"),
        ("GET", "/api/llm"),
        ("POST", "/api/llm/chat"),
        ("GET", "/api/files/places"),
        ("GET", "/auth/status"),
        ("POST", "/auth/logout"),
    ];

    async fn status(base: &str, method: &str, path: &str, headers: &[(&str, &str)]) -> StatusCode {
        let client = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build().unwrap();
        let mut request = client.request(method.parse().unwrap(), format!("{base}{path}"));
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        request.send().await.unwrap().status()
    }

    #[tokio::test]
    async fn refuses_other_sites() {
        let base = start().await;
        for (method, path) in GUARDED {
            for headers in [
                [("host", "evil.example:3001")],
                [("origin", "https://evil.example")],
                [("origin", "null")],
                [("sec-fetch-site", "cross-site")],
                [("sec-fetch-site", "same-site")],
            ] {
                assert_eq!(status(&base, method, path, &headers).await, StatusCode::FORBIDDEN, "{method} {path} {headers:?}");
            }
        }
        for path in ["/", "/auth/login", "/auth/callback"] {
            assert_eq!(status(&base, "GET", path, &[("host", "evil.example")]).await, StatusCode::FORBIDDEN, "{path}");
        }
    }

    #[tokio::test]
    async fn answers_its_own_pages() {
        let base = start().await;
        for (method, path) in GUARDED {
            let own = [("origin", base.as_str()), ("sec-fetch-site", "same-origin")];
            assert_ne!(status(&base, method, path, &own).await, StatusCode::FORBIDDEN, "{method} {path}");
        }
    }

    #[tokio::test]
    async fn microsoft_can_return_to_the_app() {
        let base = start().await;
        let from_microsoft = [("sec-fetch-site", "cross-site")];
        for path in ["/auth/login", "/auth/callback?code=x&state=unknown"] {
            assert_eq!(status(&base, "GET", path, &from_microsoft).await, StatusCode::SEE_OTHER, "{path}");
        }
        // The page itself, after the callback. The tests have no client files, so it is not found rather than refused.
        assert_eq!(status(&base, "GET", "/", &from_microsoft).await, StatusCode::NOT_FOUND);
    }
}
