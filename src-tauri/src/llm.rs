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
            .ok_or(ApiError::Failed(StatusCode::CONFLICT, "Choose Claude or ChatGPT in Settings → AI model first."))?;
        let account = stored.account(provider);
        let api_key = account
            .api_key
            .clone()
            .ok_or(ApiError::Failed(StatusCode::CONFLICT, "Add an API key in Settings → AI model first."))?;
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
        .map_err(|error| ApiError::Internal(format!("Could not save the AI model settings: {error}")))?;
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
    let detail = body["error"]["message"].as_str().unwrap_or("no details");
    let (status, message) = match status.as_u16() {
        401 | 403 => (StatusCode::BAD_GATEWAY, format!("{name} rejected the API key. Check it in Settings → AI model.")),
        404 => (StatusCode::BAD_GATEWAY, format!("{name} does not offer that model to this account: {detail}")),
        429 => (StatusCode::TOO_MANY_REQUESTS, format!("{name} is rate limiting this account. Try again shortly: {detail}")),
        _ => (StatusCode::BAD_GATEWAY, format!("{name} returned an error ({status}): {detail}")),
    };
    Err(ApiError::Upstream(status, message))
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
}

#[derive(Deserialize)]
pub struct ChatRequest {
    #[serde(default)]
    system: Option<String>,
    messages: Vec<ChatMessage>,
}

/// One turn of a conversation: the client sends the whole conversation so far and gets the model's reply.
pub async fn chat(State(state): State<AppState>, Json(request): Json<ChatRequest>) -> ApiResult {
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
    let system = request.system.as_deref().map(str::trim).filter(|system| !system.is_empty());

    let connection = state.llm.connection(None).await?;
    let model = connection
        .model
        .clone()
        .ok_or(ApiError::Failed(StatusCode::CONFLICT, "Choose a model in Settings → AI model first."))?;
    let http = &state.llm.http;
    let reply = match connection.provider {
        Provider::Anthropic => ask_claude(http, &connection.api_key, &model, system, &request.messages).await?,
        Provider::Openai => ask_chatgpt(http, &connection.api_key, &model, system, &request.messages).await?,
    };
    Ok(no_store(reply))
}

async fn ask_claude(
    http: &reqwest::Client,
    api_key: &str,
    model: &str,
    system: Option<&str>,
    messages: &[ChatMessage],
) -> Result<Value, ApiError> {
    let mut body = json!({ "model": model, "max_tokens": MAX_TOKENS, "messages": messages });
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
    let mut conversation = Vec::with_capacity(messages.len() + 1);
    if let Some(system) = system {
        conversation.push(json!({ "role": "system", "content": system }));
    }
    conversation.extend(messages.iter().map(|message| json!({ "role": message.role, "content": message.content })));
    let body = json!({ "model": model, "messages": conversation });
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
