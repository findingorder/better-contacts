//! Microsoft Graph requests on behalf of the signed-in user.

use std::sync::Arc;

use axum::http::Method;
use reqwest::header::CONTENT_TYPE;
use serde_json::Value;

use crate::auth::Auth;
use crate::server::ApiError;

pub const GRAPH_BASE: &str = "https://graph.microsoft.com/v1.0";

#[derive(Clone)]
pub struct Graph {
    http: reqwest::Client,
    auth: Arc<Auth>,
}

impl Graph {
    pub fn new(http: reqwest::Client, auth: Arc<Auth>) -> Self {
        Self { http, auth }
    }

    /// The app's HTTP client, for requests to other services.
    pub fn http(&self) -> &reqwest::Client {
        &self.http
    }

    fn url(path: &str) -> String {
        if path.starts_with(GRAPH_BASE) { path.to_string() } else { format!("{GRAPH_BASE}{path}") }
    }

    /// Sends a request and returns the successful response, or Graph's error.
    async fn request(
        &self,
        method: Method,
        path: &str,
        build: impl FnOnce(reqwest::RequestBuilder) -> reqwest::RequestBuilder,
    ) -> Result<reqwest::Response, ApiError> {
        let token = self.auth.access_token().await?;
        let response = build(self.http.request(method, Self::url(path)).bearer_auth(token))
            .send()
            .await
            .map_err(|error| ApiError::Internal(format!("Could not reach Microsoft Graph: {error}")))?;
        let status = response.status();
        if status.is_success() {
            return Ok(response);
        }
        let body = response.text().await.unwrap_or_default();
        Err(ApiError::Graph { status, body })
    }

    /// `path` is relative to the Graph v1.0 root, or a full Graph URL such as an `@odata.nextLink`.
    pub async fn send(&self, method: Method, path: &str, body: Option<&Value>) -> Result<Value, ApiError> {
        let response = self
            .request(method, path, |request| match body {
                Some(body) => request.json(body),
                None => request,
            })
            .await?;
        json_from(response).await
    }

    /// Uploads raw bytes, such as a file's content, and returns Graph's JSON answer.
    pub async fn put_bytes(&self, path: &str, content_type: &str, bytes: Vec<u8>) -> Result<Value, ApiError> {
        let response = self
            .request(Method::PUT, path, |request| request.header(CONTENT_TYPE, content_type).body(bytes))
            .await?;
        json_from(response).await
    }

    /// Downloads raw bytes, such as a file's content. Graph may redirect to a download URL, which reqwest follows
    /// without sending the access token to the other host.
    pub async fn get_bytes(&self, path: &str) -> Result<Vec<u8>, ApiError> {
        let response = self.request(Method::GET, path, |request| request).await?;
        let bytes = response
            .bytes()
            .await
            .map_err(|error| ApiError::Internal(format!("Could not read the Microsoft Graph response: {error}")))?;
        Ok(bytes.to_vec())
    }

    pub async fn get(&self, path: &str) -> Result<Value, ApiError> {
        self.send(Method::GET, path, None).await
    }
}

async fn json_from(response: reqwest::Response) -> Result<Value, ApiError> {
    let text = response
        .text()
        .await
        .map_err(|error| ApiError::Internal(format!("Could not read the Microsoft Graph response: {error}")))?;
    if text.trim().is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&text).map_err(|error| ApiError::Internal(format!("Microsoft Graph returned invalid JSON: {error}")))
}
