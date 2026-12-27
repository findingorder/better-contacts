//! Microsoft Graph requests on behalf of the signed-in user.

use std::sync::Arc;
use std::time::Duration;

use axum::http::Method;
use reqwest::header::CONTENT_TYPE;
use serde_json::Value;

use crate::auth::Auth;
use crate::server::ApiError;

pub const GRAPH_BASE: &str = "https://graph.microsoft.com/v1.0";

/// Requests to Graph in flight at once, at most: Outlook allows an app 4 at a time on one mailbox, and answers more
/// with 429 "ApplicationThrottled … MailboxConcurrency".
const MAX_CONCURRENT_REQUESTS: usize = 4;
/// Tries of a request that Graph throttles (429) or finds itself too busy for (503, 504), before giving up.
const MAX_TRIES: u32 = 4;
/// The longest wait before trying again, whatever Graph's Retry-After asks for.
const MAX_RETRY_WAIT: Duration = Duration::from_secs(30);

#[derive(Clone)]
pub struct Graph {
    http: reqwest::Client,
    auth: Arc<Auth>,
    slots: Arc<tokio::sync::Semaphore>,
}

impl Graph {
    pub fn new(http: reqwest::Client, auth: Arc<Auth>) -> Self {
        Self { http, auth, slots: Arc::new(tokio::sync::Semaphore::new(MAX_CONCURRENT_REQUESTS)) }
    }

    /// The app's HTTP client, for requests to other services.
    pub fn http(&self) -> &reqwest::Client {
        &self.http
    }

    fn url(path: &str) -> String {
        if path.starts_with(GRAPH_BASE) { path.to_string() } else { format!("{GRAPH_BASE}{path}") }
    }

    /// Sends a request and returns the successful response's body, or Graph's error. No more than
    /// `MAX_CONCURRENT_REQUESTS` are in flight at once, a body read included, and a throttled request is tried again
    /// after the wait Graph asks for.
    async fn request(
        &self,
        method: Method,
        path: &str,
        build: impl Fn(reqwest::RequestBuilder) -> reqwest::RequestBuilder,
    ) -> Result<axum::body::Bytes, ApiError> {
        let mut tries = 0;
        loop {
            tries += 1;
            let token = self.auth.access_token().await?;
            let permit = self.slots.acquire().await.map_err(|_| ApiError::Internal("The Microsoft Graph client was closed.".into()))?;
            let response = build(self.http.request(method.clone(), Self::url(path)).bearer_auth(token))
                .send()
                .await
                .map_err(|error| ApiError::Internal(format!("Could not reach Microsoft Graph: {error}")))?;
            let status = response.status();
            let retry_after = response.headers().get(reqwest::header::RETRY_AFTER)
                .and_then(|value| value.to_str().ok()).and_then(|value| value.trim().parse::<u64>().ok());
            let body = response.bytes().await;
            drop(permit);
            if status.is_success() {
                return body.map_err(|error| ApiError::Internal(format!("Could not read the Microsoft Graph response: {error}")));
            }
            let retryable = matches!(status.as_u16(), 429 | 503 | 504);
            if retryable && tries < MAX_TRIES {
                tokio::time::sleep(retry_wait(retry_after, tries)).await;
                continue;
            }
            let body = body.map(|bytes| String::from_utf8_lossy(&bytes).into_owned()).unwrap_or_default();
            return Err(ApiError::Graph { status, body });
        }
    }

    /// `path` is relative to the Graph v1.0 root, or a full Graph URL such as an `@odata.nextLink`.
    pub async fn send(&self, method: Method, path: &str, body: Option<&Value>) -> Result<Value, ApiError> {
        let bytes = self
            .request(method, path, |request| match body {
                Some(body) => request.json(body),
                None => request,
            })
            .await?;
        json_from(&bytes)
    }

    /// Uploads raw bytes, such as a file's content, and returns Graph's JSON answer.
    pub async fn put_bytes(&self, path: &str, content_type: &str, bytes: Vec<u8>) -> Result<Value, ApiError> {
        let content = axum::body::Bytes::from(bytes);
        let answer = self
            .request(Method::PUT, path, |request| request.header(CONTENT_TYPE, content_type).body(content.clone()))
            .await?;
        json_from(&answer)
    }

    /// Downloads raw bytes, such as a file's content. Graph may redirect to a download URL, which reqwest follows
    /// without sending the access token to the other host.
    pub async fn get_bytes(&self, path: &str) -> Result<Vec<u8>, ApiError> {
        Ok(self.request(Method::GET, path, |request| request).await?.to_vec())
    }

    pub async fn get(&self, path: &str) -> Result<Value, ApiError> {
        self.send(Method::GET, path, None).await
    }
}

/// How long to wait before trying a throttled request again: Graph's Retry-After, in seconds, when it gives one, or
/// else 1, 2, then 4 seconds; never more than `MAX_RETRY_WAIT`.
fn retry_wait(retry_after: Option<u64>, tries: u32) -> Duration {
    let wait = retry_after.map_or_else(|| Duration::from_secs(1 << (tries - 1).min(5)), Duration::from_secs);
    wait.min(MAX_RETRY_WAIT)
}

fn json_from(bytes: &[u8]) -> Result<Value, ApiError> {
    let text = String::from_utf8_lossy(bytes);
    if text.trim().is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&text).map_err(|error| ApiError::Internal(format!("Microsoft Graph returned invalid JSON: {error}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waits_as_graph_asks_within_a_limit() {
        assert_eq!(retry_wait(Some(3), 1), Duration::from_secs(3));
        assert_eq!(retry_wait(Some(600), 1), MAX_RETRY_WAIT);
        assert_eq!(retry_wait(None, 1), Duration::from_secs(1));
        assert_eq!(retry_wait(None, 3), Duration::from_secs(4));
    }
}
