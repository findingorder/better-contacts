//! Microsoft Graph requests on behalf of the signed-in user.

use std::sync::Arc;

use axum::http::Method;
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

    /// `path` is relative to the Graph v1.0 root, or a full Graph URL such as an `@odata.nextLink`.
    pub async fn send(&self, method: Method, path: &str, body: Option<&Value>) -> Result<Value, ApiError> {
        let url = if path.starts_with(GRAPH_BASE) { path.to_string() } else { format!("{GRAPH_BASE}{path}") };
        let token = self.auth.access_token().await?;
        let mut request = self.http.request(method, url).bearer_auth(token);
        if let Some(body) = body {
            request = request.json(body);
        }
        let response = request
            .send()
            .await
            .map_err(|error| ApiError::Internal(format!("Could not reach Microsoft Graph: {error}")))?;
        let status = response.status();
        let text = response
            .text()
            .await
            .map_err(|error| ApiError::Internal(format!("Could not read the Microsoft Graph response: {error}")))?;
        if !status.is_success() {
            return Err(ApiError::Graph { status, body: text });
        }
        if text.trim().is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_str(&text)
            .map_err(|error| ApiError::Internal(format!("Microsoft Graph returned invalid JSON: {error}")))
    }

    pub async fn get(&self, path: &str) -> Result<Value, ApiError> {
        self.send(Method::GET, path, None).await
    }
}
