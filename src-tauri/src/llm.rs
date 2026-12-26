//! `/api/llm*`: the user's own large language model account, Claude (Anthropic) or ChatGPT (OpenAI).
//!
//! Both providers sign in third-party apps with an API key: a Claude Pro or ChatGPT Plus subscription does not grant
//! API access. Keys are kept in an owner-only file in the app's data folder, like the Microsoft sign-in token. They are
//! never stored in the Microsoft account with the other settings, and never sent back to the client.

use std::fs;
use std::path::PathBuf;
use std::time::Duration;

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::Mutex;

use crate::server::{no_store, ApiError, ApiResult, AppState};

pub(crate) const ANTHROPIC_API: &str = "https://api.anthropic.com/v1";
const ANTHROPIC_VERSION: &str = "2026-10-21";
/// With `fallbacks: "default"`, a reply the model declines on safety grounds is retried on a suitable fallback model.
const ANTHROPIC_FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";
const ANTHROPIC_FALLBACK_MODELS: &[&str] =
    &["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1"];
const DEFAULT_CLAUDE_MODEL: &str = "claude-opus-5-5";
pub(crate) const OPENAI_API: &str = "https://api.openai.com/v1";
/// Replies are not streamed, so allow for long answers.
const CHAT_TIMEOUT: Duration = Duration::from_secs(300);
const LIST_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_TOKENS: u32 = 16000;

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Anthropic,
    Openai,
}

impl Provider {
    pub(crate) fn name(self) -> &'static str {
        match self {
            Provider::Anthropic => "Claude",
            Provider::Openai => "ChatGPT",
        }
    }

    fn default_model(self) -> Option<&'static str> {
        match self {
            Provider::Anthropic => Some(DEFAULT_CLAUDE_MODEL),
            // OpenAI's model names change often: the user picks one from their account's list.
            Provider::Openai => None,
        }
    }
}

#[derive(Clone, Default, Serialize, Deserialize)]
struct ProviderAccount {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    api_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    model: Option<String>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
struct Stored {
    #[serde(default)]
    provider: Option<Provider>,
    #[serde(default)]
    anthropic: ProviderAccount,
    #[serde(default)]
    openai: ProviderAccount,
}

impl Stored {
    fn account(&self, provider: Provider) -> &ProviderAccount {
        match provider {
            Provider::Anthropic => &self.anthropic,
            Provider::Openai => &self.openai,
        }
    }

    fn account_mut(&mut self, provider: Provider) -> &mut ProviderAccount {
        match provider {
            Provider::Anthropic => &mut self.anthropic,
            Provider::Openai => &mut self.openai,
        }
    }
}

pub struct Llm {
    path: PathBuf,
    http: reqwest::Client,
    stored: Mutex<Stored>,
}

/// What a request to a provider needs, copied out so the lock is not held while waiting for the reply.
pub(crate) struct Connection {
    pub(crate) provider: Provider,
    pub(crate) api_key: String,
    pub(crate) model: Option<String>,
}

impl Llm {
    pub fn new(data_dir: PathBuf, http: reqwest::Client) -> Self {
        let path = data_dir.join("language-model.json");
        let stored = fs::read(&path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
        Self { path, http, stored: Mutex::new(stored) }
    }

    /// The app's own data folder, where other parts keep their files.
    pub(crate) fn data_dir(&self) -> &std::path::Path {
        self.path.parent().unwrap_or(&self.path)
    }

    pub(crate) fn http(&self) -> &reqwest::Client {
        &self.http
    }

    pub(crate) async fn connection(&self, provider: Option<Provider>) -> Result<Connection, ApiError> {
        let stored = self.stored.lock().await;
        let provider = provider
            .or(stored.provider)
            .ok_or(ApiError::Failed(StatusCode::CONFLICT, "Choose Claude or ChatGPT in Settings → AI agent first."))?;
        let account = stored.account(provider);
        let api_key = account
            .api_key
            .clone()
            .ok_or(ApiError::Failed(StatusCode::CONFLICT, "Add an API key in Settings → AI agent first."))?;
        let model = account.model.clone().or_else(|| provider.default_model().map(str::to_string));
        Ok(Connection { provider, api_key, model })
    }
}

fn key_hint(key: &str) -> String {
    let tail: Vec<char> = key.chars().rev().take(4).collect();
    format!("…{}", tail.into_iter().rev().collect::<String>())
}

fn view(stored: &Stored) -> Value {
    let account = |provider: Provider| {
        let account = stored.account(provider);
        json!({
            "configured": account.api_key.is_some(),
            "keyHint": account.api_key.as_deref().map(key_hint),
            "model": account.model.as_deref().or(provider.default_model()),
        })
    };
    json!({
        "provider": stored.provider,
        "anthropic": account(Provider::Anthropic),
        "openai": account(Provider::Openai),
    })
}

pub async fn load(State(state): State<AppState>) -> ApiResult {
    Ok(no_store(view(&*state.llm.stored.lock().await)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountChanges {
    /// An empty string removes the saved key.
    api_key: Option<String>,
    /// An empty string returns to the provider's default model.
    model: Option<String>,
}

#[derive(Deserialize)]
pub struct SaveRequest {
    provider: Option<Provider>,
    anthropic: Option<AccountChanges>,
    openai: Option<AccountChanges>,
}

fn apply(account: &mut ProviderAccount, changes: AccountChanges) -> Result<(), ApiError> {
    if let Some(key) = changes.api_key {
        let key = key.trim();
        if key.is_empty() {
            account.api_key = None;
        } else if key.len() < 20 || key.len() > 512 || key.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err(ApiError::BadRequest("That does not look like an API key. Paste the whole key."));
        } else {
            account.api_key = Some(key.to_string());
        }
    }
    if let Some(model) = changes.model {
        let model = model.trim();
        if model.is_empty() {
            account.model = None;
        } else if model.len() > 128 || !model.chars().all(|c| c.is_ascii_alphanumeric() || "._:-/".contains(c)) {
            return Err(ApiError::BadRequest("That is not a valid model name."));
        } else {
            account.model = Some(model.to_string());
        }
    }
    Ok(())
}

pub async fn save(State(state): State<AppState>, Json(request): Json<SaveRequest>) -> ApiResult {
    let mut stored = state.llm.stored.lock().await;
    let mut next = stored.clone();
    if let Some(provider) = request.provider {
        next.provider = Some(provider);
    }
    for (provider, changes) in [(Provider::Anthropic, request.anthropic), (Provider::Openai, request.openai)] {
        if let Some(changes) = changes {
            apply(next.account_mut(provider), changes)?;
        }
    }
    let bytes = serde_json::to_vec(&next).map_err(|error| ApiError::Internal(error.to_string()))?;
    crate::storage::write_private(&state.llm.path, &bytes)
        .map_err(|error| ApiError::Internal(format!("Could not save the AI agent settings: {error}")))?;
    *stored = next;
    Ok(no_store(view(&stored)))
}

/// Sends a request to a provider and returns its JSON reply, turning failures into messages the user can act on.
pub(crate) async fn send(request: reqwest::RequestBuilder, provider: Provider) -> Result<Value, ApiError> {
    let name = provider.name();
    let response = request.send().await.map_err(|error| {
        let reason = if error.is_timeout() { "it took too long to answer".to_string() } else { error.to_string() };
        ApiError::Upstream(StatusCode::BAD_GATEWAY, format!("Could not reach {name}: {reason}"))
    })?;
    let status = response.status();
    let body: Value = response.json().await.unwrap_or(Value::Null);
    if status.is_success() {
        return Ok(body);
    }
    Err(upstream_error(status, &body, provider))
}

/// A provider's error reply as a message the user can act on.
fn upstream_error(status: reqwest::StatusCode, body: &Value, provider: Provider) -> ApiError {
    let name = provider.name();
    let detail = body["error"]["message"].as_str().unwrap_or("no details");
    let (status, message) = match status.as_u16() {
        401 | 403 => (StatusCode::BAD_GATEWAY, format!("{name} rejected the API key. Check it in Settings → AI agent.")),
        404 => (StatusCode::BAD_GATEWAY, format!("{name} does not offer that model to this account: {detail}")),
        429 => (StatusCode::TOO_MANY_REQUESTS, format!("{name} is rate limiting this account. Try again shortly: {detail}")),
        _ => (StatusCode::BAD_GATEWAY, format!("{name} returned an error ({status}): {detail}")),
    };
    ApiError::Upstream(status, message)
}

pub(crate) fn anthropic_request(http: &reqwest::Client, method: reqwest::Method, path: &str, api_key: &str) -> reqwest::RequestBuilder {
    http.request(method, format!("{ANTHROPIC_API}{path}"))
        .header("x-api-key", api_key)
        .header("anthropic-version", ANTHROPIC_VERSION)
}

/// On models that support it, a reply the model declines on safety grounds is retried on a suitable fallback model.
pub(crate) fn with_fallbacks(request: reqwest::RequestBuilder, body: &mut Value, model: &str) -> reqwest::RequestBuilder {
    if ANTHROPIC_FALLBACK_MODELS.contains(&model) {
        body["fallbacks"] = json!("default");
        request.header("anthropic-beta", ANTHROPIC_FALLBACK_BETA)
    } else {
        request
    }
}

#[derive(Deserialize)]
pub struct ModelsQuery {
    provider: Option<Provider>,
}

/// The models the saved key can use, so the user can pick one.
pub async fn models(State(state): State<AppState>, Query(query): Query<ModelsQuery>) -> ApiResult {
    let connection = state.llm.connection(query.provider).await?;
    let http = &state.llm.http;
    let mut models: Vec<Value> = match connection.provider {
        Provider::Anthropic => {
            let request = anthropic_request(http, reqwest::Method::GET, "/models?limit=1000", &connection.api_key);
            let body = send(request.timeout(LIST_TIMEOUT), connection.provider).await?;
            body["data"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|model| {
                    let id = model["id"].as_str()?;
                    Some(json!({ "id": id, "name": model["display_name"].as_str().unwrap_or(id) }))
                })
                .collect()
        }
        Provider::Openai => {
            let request = http.get(format!("{OPENAI_API}/models")).bearer_auth(&connection.api_key);
            let body = send(request.timeout(LIST_TIMEOUT), connection.provider).await?;
            // The list also holds embedding, image, audio and moderation models, which cannot hold a conversation.
            const NOT_CHAT: &[&str] =
                &["embedding", "whisper", "tts", "dall-e", "image", "audio", "realtime", "transcribe", "moderation", "search", "davinci", "babbage"];
            let mut ids: Vec<&str> = body["data"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|model| model["id"].as_str())
                .filter(|id| !NOT_CHAT.iter().any(|word| id.contains(word)))
                .collect();
            ids.sort_unstable_by(|a, b| b.cmp(a));
            ids.into_iter().map(|id| json!({ "id": id, "name": id })).collect()
        }
    };
    models.dedup_by(|a, b| a["id"] == b["id"]);
    Ok(no_store(json!({ "models": models })))
}

#[derive(Deserialize, Serialize)]
pub struct ChatMessage {
    role: String,
    content: String,
    /// Images the user attached to the message, shown to the model ahead of its text.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    images: Vec<ChatImage>,
}

#[derive(Deserialize, Serialize)]
pub struct ChatImage {
    /// image/jpeg, image/png, or image/webp, checked against the image itself.
    media_type: String,
    /// The image, base64-encoded.
    data: String,
}

/// The most images a conversation may carry, all its messages together.
const MAX_CHAT_IMAGES: usize = 20;
/// The largest chat request, images included: a conversation is sent whole with each question.
pub const MAX_CHAT_REQUEST_BYTES: usize = 40_000_000;

/// The conversation as Claude takes it: each message's images, then its text.
fn claude_messages(messages: &[ChatMessage]) -> Value {
    Value::Array(messages.iter().map(|message| {
        if message.images.is_empty() {
            return json!({ "role": message.role, "content": message.content });
        }
        let mut content: Vec<Value> = message.images.iter()
            .map(|image| json!({ "type": "image", "source": { "type": "base64", "media_type": image.media_type, "data": image.data } }))
            .collect();
        if !message.content.trim().is_empty() {
            content.push(json!({ "type": "text", "text": message.content }));
        }
        json!({ "role": message.role, "content": content })
    }).collect())
}

/// The conversation as ChatGPT takes it: the system prompt first, then each message's images and text.
fn openai_messages(system: Option<&str>, messages: &[ChatMessage]) -> Vec<Value> {
    let mut conversation = Vec::with_capacity(messages.len() + 1);
    if let Some(system) = system {
        conversation.push(json!({ "role": "system", "content": system }));
    }
    conversation.extend(messages.iter().map(|message| {
        if message.images.is_empty() {
            return json!({ "role": message.role, "content": message.content });
        }
        let mut content: Vec<Value> = message.images.iter()
            .map(|image| json!({ "type": "image_url", "image_url": { "url": format!("data:{};base64,{}", image.media_type, image.data) } }))
            .collect();
        if !message.content.trim().is_empty() {
            content.push(json!({ "type": "text", "text": message.content }));
        }
        json!({ "role": message.role, "content": content })
    }));
    conversation
}

#[derive(Deserialize)]
pub struct ChatRequest {
    #[serde(default)]
    system: Option<String>,
    messages: Vec<ChatMessage>,
}

/// One turn of a conversation: the client sends the whole conversation so far and gets the model's reply.
pub async fn chat(State(state): State<AppState>, Json(request): Json<ChatRequest>) -> ApiResult {
    check_conversation(&request)?;
    let system = request.system.as_deref().map(str::trim).filter(|system| !system.is_empty());

    let connection = state.llm.connection(None).await?;
    let model = connection
        .model
        .clone()
        .ok_or(ApiError::Failed(StatusCode::CONFLICT, "Choose a model in Settings → AI agent first."))?;
    let http = &state.llm.http;
    let reply = match connection.provider {
        Provider::Anthropic => ask_claude(http, &connection.api_key, &model, system, &request.messages).await?,
        Provider::Openai => ask_chatgpt(http, &connection.api_key, &model, system, &request.messages).await?,
    };
    Ok(no_store(reply))
}

fn check_conversation(request: &ChatRequest) -> Result<(), ApiError> {
    if request.messages.is_empty() || request.messages.len() > 200 {
        return Err(ApiError::BadRequest("A conversation needs between 1 and 200 messages."));
    }
    if request.messages.first().map(|message| message.role.as_str()) != Some("user")
        || request.messages.last().map(|message| message.role.as_str()) != Some("user")
    {
        return Err(ApiError::BadRequest("A conversation must start and end with a user message."));
    }
    if request.messages.iter().any(|message| !["user", "assistant"].contains(&message.role.as_str())) {
        return Err(ApiError::BadRequest("Each message's role must be user or assistant."));
    }
    let images: Vec<&ChatImage> = request.messages.iter().flat_map(|message| &message.images).collect();
    if images.len() > MAX_CHAT_IMAGES {
        return Err(ApiError::BadRequest("A conversation can carry at most 20 images. Start a new chat."));
    }
    if request.messages.iter().any(|message| message.role == "assistant" && !message.images.is_empty()) {
        return Err(ApiError::BadRequest("Only the user's messages can carry images."));
    }
    for image in images {
        use base64::Engine as _;
        let bytes = base64::engine::general_purpose::STANDARD.decode(&image.data)
            .map_err(|_| ApiError::BadRequest("An image in the conversation is not valid base64."))?;
        match crate::card_scans::image_type(&bytes) {
            Some((media_type, _)) if media_type == image.media_type => {}
            _ => return Err(ApiError::BadRequest("Images must be JPEG, PNG, or WebP.")),
        }
    }
    Ok(())
}

/// The longest a conversation's text may be, in characters, system prompt included: well within every model's window.
const MAX_CONVERSATION_CHARS: usize = 400_000;

/// `POST /api/llm/chat/stream`: one turn of a conversation, the reply sent as it is written, for the Ask panel.
///
/// The answer is newline-delimited JSON: `{"text": "…"}` for each piece of the reply, then `{"done": true,
/// "truncated": bool}`, or `{"error": "…"}` if the provider fails partway. A failure before the reply starts is an
/// ordinary error response.
pub async fn chat_stream(State(state): State<AppState>, Json(request): Json<ChatRequest>) -> ApiResult {
    check_conversation(&request)?;
    let length = request.system.as_deref().map_or(0, str::len) + request.messages.iter().map(|message| message.content.len()).sum::<usize>();
    if length > MAX_CONVERSATION_CHARS {
        return Err(ApiError::BadRequest("The conversation is too long. Start a new chat."));
    }
    let system = request.system.as_deref().map(str::trim).filter(|system| !system.is_empty());
    let connection = state.llm.connection(None).await?;
    let model = connection
        .model
        .clone()
        .ok_or(ApiError::Failed(StatusCode::CONFLICT, "Choose a model in Settings → AI agent first."))?;
    let http = &state.llm.http;
    let provider = connection.provider;
    let request = match provider {
        Provider::Anthropic => {
            let mut body = json!({
                "model": model, "max_tokens": MAX_TOKENS, "messages": claude_messages(&request.messages), "stream": true,
                "thinking": { "type": "adaptive" },
            });
            if !is_newer_claude(&model) {
                body.as_object_mut().map(|body| body.remove("thinking"));
            }
            if let Some(system) = system {
                body["system"] = json!(system);
            }
            let builder = anthropic_request(http, reqwest::Method::POST, "/messages", &connection.api_key).timeout(CHAT_TIMEOUT);
            with_fallbacks(builder, &mut body, &model).json(&body)
        }
        Provider::Openai => {
            let conversation = openai_messages(system, &request.messages);
            http.post(format!("{OPENAI_API}/chat/completions")).bearer_auth(&connection.api_key).timeout(CHAT_TIMEOUT)
                .json(&json!({ "model": model, "messages": conversation, "stream": true }))
        }
    };
    let name = provider.name();
    let mut response = request.send().await.map_err(|error| {
        let reason = if error.is_timeout() { "it took too long to answer".to_string() } else { error.to_string() };
        ApiError::Upstream(StatusCode::BAD_GATEWAY, format!("Could not reach {name}: {reason}"))
    })?;
    if !response.status().is_success() {
        let status = response.status();
        let body: Value = response.json().await.unwrap_or(Value::Null);
        return Err(upstream_error(status, &body, provider));
    }

    let (sender, receiver) = tokio::sync::mpsc::channel::<String>(64);
    tokio::spawn(async move {
        let mut events = StreamEvents::default();
        let mut truncated = false;
        loop {
            let chunk = match response.chunk().await {
                Ok(Some(chunk)) => chunk,
                Ok(None) => break,
                Err(error) => {
                    let _ = sender.send(event_line(json!({ "error": format!("{name} stopped answering: {error}") }))).await;
                    return;
                }
            };
            for data in events.push(&chunk) {
                let Ok(event) = serde_json::from_str::<Value>(&data) else { continue };
                match read_stream_event(provider, &event) {
                    StreamEvent::Text(text) => {
                        if sender.send(event_line(json!({ "text": text }))).await.is_err() {
                            return; // The page stopped listening: Stop, or the panel closed.
                        }
                    }
                    StreamEvent::Truncated => truncated = true,
                    StreamEvent::Refused => {
                        let _ = sender.send(event_line(json!({ "error": format!("{name} declined to answer this.") }))).await;
                        return;
                    }
                    StreamEvent::Failed(message) => {
                        let _ = sender.send(event_line(json!({ "error": format!("{name}: {message}") }))).await;
                        return;
                    }
                    StreamEvent::Other => {}
                }
            }
        }
        let _ = sender.send(event_line(json!({ "done": true, "truncated": truncated }))).await;
    });
    let stream = futures_util::stream::unfold(receiver, |mut receiver| async move {
        receiver.recv().await.map(|line| (Ok::<_, std::convert::Infallible>(line), receiver))
    });
    Ok((
        [(axum::http::header::CONTENT_TYPE, "application/x-ndjson"), (axum::http::header::CACHE_CONTROL, "no-store")],
        axum::body::Body::from_stream(stream),
    ).into_response())
}

fn event_line(event: Value) -> String {
    format!("{event}\n")
}

/// Whether the Claude model takes adaptive thinking (Claude 4.6 and later).
fn is_newer_claude(model: &str) -> bool {
    !["claude-3", "claude-haiku-4-5", "claude-sonnet-4-5", "claude-opus-4-5", "claude-opus-4-1", "claude-opus-4-0", "claude-sonnet-4-0"]
        .iter().any(|old| model.starts_with(old))
}

/// The `data:` lines of a server-sent event stream, gathered across the chunks they arrive in.
#[derive(Default)]
struct StreamEvents {
    pending: Vec<u8>,
}

impl StreamEvents {
    fn push(&mut self, chunk: &[u8]) -> Vec<String> {
        self.pending.extend_from_slice(chunk);
        let mut found = Vec::new();
        while let Some(end) = self.pending.iter().position(|&byte| byte == b'\n') {
            let line: Vec<u8> = self.pending.drain(..=end).collect();
            let line = String::from_utf8_lossy(&line);
            if let Some(data) = line.trim_end().strip_prefix("data:") {
                let data = data.trim_start();
                if !data.is_empty() && data != "[DONE]" {
                    found.push(data.to_string());
                }
            }
        }
        found
    }
}

enum StreamEvent {
    Text(String),
    Truncated,
    Refused,
    Failed(String),
    Other,
}

/// What one streamed event from a provider says.
fn read_stream_event(provider: Provider, event: &Value) -> StreamEvent {
    match provider {
        Provider::Anthropic => match event["type"].as_str() {
            Some("content_block_delta") if event["delta"]["type"] == "text_delta" => {
                StreamEvent::Text(event["delta"]["text"].as_str().unwrap_or_default().to_string())
            }
            Some("message_delta") => match event["delta"]["stop_reason"].as_str() {
                Some("max_tokens") => StreamEvent::Truncated,
                Some("refusal") => StreamEvent::Refused,
                _ => StreamEvent::Other,
            },
            Some("error") => StreamEvent::Failed(event["error"]["message"].as_str().unwrap_or("it stopped answering").to_string()),
            _ => StreamEvent::Other,
        },
        Provider::Openai => {
            let choice = &event["choices"][0];
            if let Some(text) = choice["delta"]["content"].as_str().filter(|text| !text.is_empty()) {
                StreamEvent::Text(text.to_string())
            } else if choice["delta"]["refusal"].is_string() {
                StreamEvent::Refused
            } else if choice["finish_reason"] == "length" {
                StreamEvent::Truncated
            } else if let Some(message) = event["error"]["message"].as_str() {
                StreamEvent::Failed(message.to_string())
            } else {
                StreamEvent::Other
            }
        }
    }
}

async fn ask_claude(
    http: &reqwest::Client,
    api_key: &str,
    model: &str,
    system: Option<&str>,
    messages: &[ChatMessage],
) -> Result<Value, ApiError> {
    let mut body = json!({ "model": model, "max_tokens": MAX_TOKENS, "messages": claude_messages(messages) });
    if let Some(system) = system {
        body["system"] = json!(system);
    }
    let request = anthropic_request(http, reqwest::Method::POST, "/messages", api_key).timeout(CHAT_TIMEOUT);
    let request = with_fallbacks(request, &mut body, model);
    let response = send(request.json(&body), Provider::Anthropic).await?;
    if response["stop_reason"] == "refusal" {
        return Err(ApiError::Upstream(StatusCode::UNPROCESSABLE_ENTITY, "Claude declined to answer this.".into()));
    }
    let text: String = response["content"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|block| block["type"] == "text")
        .filter_map(|block| block["text"].as_str())
        .collect();
    Ok(json!({
        "provider": Provider::Anthropic,
        "model": response["model"].as_str().unwrap_or(model),
        "text": text,
        "truncated": response["stop_reason"] == "max_tokens",
    }))
}

async fn ask_chatgpt(
    http: &reqwest::Client,
    api_key: &str,
    model: &str,
    system: Option<&str>,
    messages: &[ChatMessage],
) -> Result<Value, ApiError> {
    let body = json!({ "model": model, "messages": openai_messages(system, messages) });
    let request = http.post(format!("{OPENAI_API}/chat/completions")).bearer_auth(api_key).timeout(CHAT_TIMEOUT);
    let response = send(request.json(&body), Provider::Openai).await?;
    let choice = &response["choices"][0];
    if choice["message"]["refusal"].is_string() {
        return Err(ApiError::Upstream(StatusCode::UNPROCESSABLE_ENTITY, "ChatGPT declined to answer this.".into()));
    }
    Ok(json!({
        "provider": Provider::Openai,
        "model": response["model"].as_str().unwrap_or(model),
        "text": choice["message"]["content"].as_str().unwrap_or_default(),
        "truncated": choice["finish_reason"] == "length",
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn puts_images_ahead_of_the_text() {
        let message = ChatMessage { role: "user".into(), content: "Who is this?".into(),
            images: vec![ChatImage { media_type: "image/png".into(), data: "AAAA".into() }] };
        let claude = claude_messages(std::slice::from_ref(&message));
        assert_eq!(claude[0]["content"][0]["type"], "image");
        assert_eq!(claude[0]["content"][1]["text"], "Who is this?");
        let openai = openai_messages(Some("Be brief."), std::slice::from_ref(&message));
        assert_eq!(openai[0]["role"], "system");
        assert_eq!(openai[1]["content"][0]["image_url"]["url"], "data:image/png;base64,AAAA");
        let plain = ChatMessage { role: "user".into(), content: "Hi".into(), images: Vec::new() };
        assert_eq!(claude_messages(&[plain])[0]["content"], "Hi");
    }

    #[test]
    fn gathers_event_lines_across_chunks() {
        let mut events = StreamEvents::default();
        assert!(events.push(b"event: content_block_delta\ndata: {\"a\":").is_empty());
        assert_eq!(events.push(b"1}\n\ndata: [DONE]\n"), vec!["{\"a\":1}".to_string()]);
    }

    #[test]
    fn reads_claude_and_chatgpt_stream_events() {
        let text = |provider, event: Value| match read_stream_event(provider, &event) { StreamEvent::Text(text) => text, _ => String::new() };
        assert_eq!(text(Provider::Anthropic, json!({ "type": "content_block_delta", "delta": { "type": "text_delta", "text": "Hi" } })), "Hi");
        assert_eq!(text(Provider::Anthropic, json!({ "type": "content_block_delta", "delta": { "type": "thinking_delta", "thinking": "x" } })), "");
        assert!(matches!(read_stream_event(Provider::Anthropic, &json!({ "type": "message_delta", "delta": { "stop_reason": "max_tokens" } })), StreamEvent::Truncated));
        assert_eq!(text(Provider::Openai, json!({ "choices": [{ "delta": { "content": "Yo" } }] })), "Yo");
        assert!(matches!(read_stream_event(Provider::Openai, &json!({ "choices": [{ "delta": {}, "finish_reason": "length" }] })), StreamEvent::Truncated));
    }
}
