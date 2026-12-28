//! `/api/llm*`: the user's own large language model account, Claude (Anthropic) or ChatGPT (OpenAI).
//!
//! Both providers sign in third-party apps with an API key: a Claude Pro or ChatGPT Plus subscription does not grant
//! API access. Keys are kept in an owner-only file in the app's data folder, like the Microsoft sign-in token. They are
//! never stored in the Microsoft account with the other settings, and never sent back to the client.

use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::time::Duration;

use base64::Engine as _;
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
/// Allow for long answers: a reply to the Ask panel streams, but the other requests wait for the whole answer.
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

/// `POST /api/llm/chat/stream`: one turn of a conversation for the Ask panel, the reply sent as it is written. The AI
/// agent can look through the user's contacts with the tools in `contact_queries`; the server runs each tool call and
/// sends the answer back, until the agent has replied.
///
/// The answer is newline-delimited JSON: `{"text": "…"}` for each piece of the reply, `{"activity": "…"}` for each
/// lookup the agent makes, such as "Searched contacts where givenName equals “mark”: 7 found", then
/// `{"done": true, "truncated": bool}`, or `{"error": "…"}` if it fails.
pub async fn chat_stream(State(state): State<AppState>, Json(request): Json<ChatRequest>) -> ApiResult {
    check_conversation(&request)?;
    let length = request.system.as_deref().map_or(0, str::len) + request.messages.iter().map(|message| message.content.len()).sum::<usize>();
    if length > MAX_CONVERSATION_CHARS {
        return Err(ApiError::BadRequest("The conversation is too long. Start a new chat."));
    }
    let connection = state.llm.connection(None).await?;
    let model = connection
        .model
        .clone()
        .ok_or(ApiError::Failed(StatusCode::CONFLICT, "Choose a model in Settings → AI agent first."))?;

    let (sender, receiver) = tokio::sync::mpsc::channel::<String>(64);
    tokio::spawn(async move {
        let system = request.system.as_deref().map(str::trim).filter(|system| !system.is_empty()).map(str::to_string);
        let mut agent = Agent { state: &state, sender: &sender, contacts: None, wrote: false };
        let finished = match connection.provider {
            Provider::Anthropic => agent.claude(&connection.api_key, &model, system.as_deref(), &request.messages).await,
            Provider::Openai => agent.chatgpt(&connection.api_key, &model, system.as_deref(), &request.messages).await,
        };
        let event = match finished {
            Ok(truncated) => json!({ "done": true, "truncated": truncated }),
            Err(Stop::Listener) => return,
            Err(Stop::Failed(message)) => json!({ "error": message }),
        };
        let _ = sender.send(event_line(event)).await;
    });
    let stream = futures_util::stream::unfold(receiver, |mut receiver| async move {
        receiver.recv().await.map(|line| (Ok::<_, std::convert::Infallible>(line), receiver))
    });
    Ok((
        [(axum::http::header::CONTENT_TYPE, "application/x-ndjson"), (axum::http::header::CACHE_CONTROL, "no-store")],
        axum::body::Body::from_stream(stream),
    ).into_response())
}

/// Requests to the provider in one turn, at most: each tool call the agent makes takes one more.
const MAX_AGENT_ROUNDS: usize = 12;
/// Web searches and pages Claude may open in one turn of the chat.
const MAX_WEB_SEARCHES: u32 = 5;
const MAX_WEB_FETCHES: u32 = 8;
/// Images `show_images` shows at once, at most.
const MAX_SHOWN_IMAGES: usize = 8;
/// Images larger than this are shown to the user but not sent back to Claude, to keep the request small.
const MAX_IMAGE_BYTES_FOR_AGENT: usize = 1_500_000;

/// The tool with which Claude shows images it found on the web in the reply, as thumbnails the user can choose from.
fn show_images_tool() -> Value {
    json!({
        "name": "show_images",
        "description": "Show images you found on the web to the user, as thumbnails in your reply: they click one to crop it and save it \
            as the image of the contact they have open. Give the direct address of each image file (JPEG, PNG or WebP, not SVG, \
            and not a web page), found with web_search and web_fetch, best first, at most 8. The server downloads them; images \
            from LinkedIn, Facebook, Instagram, X, TikTok and Pinterest are refused. The answer says which could be shown and \
            includes them, numbered in the order shown, so you can check them and tell the user which look right.",
        "input_schema": {
            "type": "object",
            "properties": {
                "images": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "image": { "type": "string", "description": "The image file's https address." },
                            "page": { "type": "string", "description": "The page it was found on." },
                            "caption": { "type": "string", "description": "A few words on what it is, such as the site it is from." }
                        },
                        "required": ["image"]
                    }
                }
            },
            "required": ["images"]
        }
    })
}

/// Why a turn ended early: the page stopped listening (Stop, or the panel closed), or something failed.
enum Stop {
    Listener,
    Failed(String),
}

/// One turn of the Ask panel's conversation: talks to the provider, runs the tools it calls, and streams the reply.
struct Agent<'a> {
    state: &'a AppState,
    sender: &'a tokio::sync::mpsc::Sender<String>,
    /// The user's contacts, read the first time the agent looks at them in this turn.
    contacts: Option<std::sync::Arc<Vec<Value>>>,
    /// Whether any of the reply has been sent, so text after a tool call starts a new paragraph.
    wrote: bool,
}

impl Agent<'_> {
    async fn send(&self, event: Value) -> Result<(), Stop> {
        self.sender.send(event_line(event)).await.map_err(|_| Stop::Listener)
    }

    async fn write(&mut self, text: &str, round_started: &mut bool) -> Result<(), Stop> {
        if text.is_empty() {
            return Ok(());
        }
        if !*round_started && self.wrote {
            self.send(json!({ "text": "\n\n" })).await?;
        }
        *round_started = true;
        self.wrote = true;
        self.send(json!({ "text": text })).await
    }

    /// Runs a tool call and tells the user what it did. The answer goes back to the agent: text, and for Claude, the
    /// images that `show_images` showed, so it can say which are right.
    async fn run_tool(&mut self, name: &str, input: &Value) -> Result<Value, Stop> {
        if name == "show_images" {
            return self.show_images(input).await;
        }
        if name == "show_contact_images" {
            return self.show_contact_images(input).await;
        }
        if name == "find_company_logos" {
            return self.find_company_logos(input).await;
        }
        if name == "update_contact" {
            return self.update_contact(input).await;
        }
        if name == "create_contact" {
            return self.create_contact(input).await;
        }
        let contacts = self.contacts().await?;
        let (answer, activity) = crate::contact_queries::run_tool(name, input, &contacts);
        self.send(json!({ "activity": activity })).await?;
        Ok(json!(answer.to_string()))
    }

    /// Changes a contact's fields, as the user asked, through the same checks as the contact form. The page is told,
    /// so it shows the contact as changed. The fields' earlier values go back to the agent, to undo if asked.
    async fn update_contact(&mut self, input: &Value) -> Result<Value, Stop> {
        let id = input["id"].as_str().unwrap_or_default().trim().to_string();
        let contacts = self.contacts().await?;
        let Some(before) = contacts.iter().find(|contact| contact["id"].as_str() == Some(id.as_str())).cloned() else {
            return Ok(json!("Not saved: no contact has that id. Find it with query_contacts."));
        };
        let form = match crate::contact_queries::contact_form_changes(&input["changes"], &before) {
            Ok(form) => form,
            Err(problem) => return Ok(json!(format!("Not saved: {problem}"))),
        };
        let changed: Vec<String> = input["changes"].as_object().into_iter().flatten().map(|(field, _)| field.clone()).collect();
        let earlier = crate::contact_queries::earlier_values(&input["changes"], &before);
        let name = before["name"].as_str().unwrap_or("the contact").to_string();
        if let Err(error) = crate::contacts::save_changes(self.state, &id, form).await {
            self.send(json!({ "activity": format!("Could not update {name}") })).await?;
            return Ok(json!(format!("Not saved: {}", error.message())));
        }
        self.contacts = None;
        self.send(json!({ "activity": format!("Updated {name}: {}", changed.join(", ")) })).await?;
        self.send(json!({ "contactChanged": id })).await?;
        Ok(json!(format!("Saved {name}'s {}. The earlier values, null where empty: {}", changed.join(", "), earlier)))
    }

    /// Creates a contact, as the user asked, through the same checks as the contact form. The page is sent the contact,
    /// and opens it for editing.
    async fn create_contact(&mut self, input: &Value) -> Result<Value, Stop> {
        let (form, extras) = match crate::contact_queries::new_contact_form(&input["fields"]) {
            Ok(parts) => parts,
            Err(problem) => return Ok(json!(format!("Not created: {problem}"))),
        };
        let name = form["displayName"].as_str().unwrap_or("the contact").to_string();
        let mut created = match crate::contacts::create_contact(self.state, form).await {
            Ok(created) => created,
            Err(error) => {
                self.send(json!({ "activity": format!("Could not create {name}") })).await?;
                return Ok(json!(format!("Not created: {}", error.message())));
            }
        };
        self.contacts = None;
        let id = created["id"].as_str().unwrap_or_default().to_string();
        // Saved apart, so that if they fail the agent knows the contact exists, and does not create it again.
        let mut problems = String::new();
        for (field, value) in extras.as_object().into_iter().flatten() {
            match crate::contacts::save_changes(self.state, &id, json!({ field.as_str(): value })).await {
                Ok(saved) => created[field.as_str()] = saved[field.as_str()].clone(),
                Err(error) => problems.push_str(&format!(" Its {field} was not saved: {}", error.message())),
            }
        }
        self.send(json!({ "activity": format!("Created {name}") })).await?;
        self.send(json!({ "contactCreated": created })).await?;
        Ok(json!(format!("Created {name}, with the id {id}. It is now open in the app for the user to check and edit.{problems}")))
    }

    /// The user's contacts, read the first time the agent looks at them (and kept a little while across questions).
    async fn contacts(&mut self) -> Result<std::sync::Arc<Vec<Value>>, Stop> {
        if let Some(contacts) = &self.contacts {
            return Ok(contacts.clone());
        }
        let loaded = crate::contact_queries::load_contacts(self.state).await
            .map_err(|error| Stop::Failed(format!("Could not read your contacts for the AI agent: {}", error.message())))?;
        self.contacts = Some(loaded.clone());
        Ok(loaded)
    }

    /// Shows the images saved on other contacts at a similarly named company: the whole search in one step, looking
    /// only at contacts that have an image.
    async fn find_company_logos(&mut self, input: &Value) -> Result<Value, Stop> {
        let company = input["company"].as_str().unwrap_or_default().trim().to_string();
        let exclude = input["exclude_id"].as_str().unwrap_or_default();
        let contacts = self.contacts().await?;
        let matches: Vec<(String, String)> = crate::contact_queries::company_matches(&company, exclude, &contacts).into_iter()
            .filter_map(|contact| Some((contact["id"].as_str()?.to_string(), contact["name"].as_str().unwrap_or("A contact").to_string())))
            .collect();
        let found = matches.len();
        self.send(json!({ "activity": format!("Looked for contacts at “{company}” with an image: {found} found") })).await?;
        if matches.is_empty() {
            return Ok(json!(format!("No other contact at a company named like “{company}” has an image.")));
        }
        self.show_images_of(matches.into_iter().take(crate::contact_queries::max_logos()).collect()).await
    }

    /// Shows the images saved on the contacts the agent names, as thumbnails the user can click to put on the open
    /// contact. Contacts known to have none are left out without asking Outlook.
    async fn show_contact_images(&mut self, input: &Value) -> Result<Value, Stop> {
        let contacts = self.contacts().await?;
        let mut wanted = Vec::new();
        let mut lines = Vec::new();
        for id in input["ids"].as_array().into_iter().flatten().filter_map(Value::as_str).take(MAX_SHOWN_IMAGES) {
            match contacts.iter().find(|contact| contact["id"].as_str() == Some(id)) {
                None => lines.push(format!("No contact has the id {id}.")),
                Some(contact) if contact["hasImage"] == Value::Bool(false) => lines.push(format!("{} has no image.", contact["name"].as_str().unwrap_or("A contact"))),
                Some(contact) => wanted.push((id.to_string(), contact["name"].as_str().unwrap_or("A contact").to_string())),
            }
        }
        let answer = self.show_images_of(wanted).await?;
        if lines.is_empty() {
            return Ok(answer);
        }
        let mut parts = answer.as_array().cloned().unwrap_or_default();
        parts.push(json!({ "type": "text", "text": lines.join("\n") }));
        Ok(Value::Array(parts))
    }

    /// Loads the images of these contacts (id, name) all at once and shows them as thumbnails, numbered in order.
    async fn show_images_of(&mut self, contacts: Vec<(String, String)>) -> Result<Value, Stop> {
        let state = self.state;
        let loads = contacts.iter().map(|(id, _)| crate::contact_photos::contact_image(state, id));
        let images = futures_util::future::join_all(loads).await;
        let mut shown = Vec::new();
        let mut for_agent = Vec::new();
        let mut lines = Vec::new();
        for ((_, name), image) in contacts.iter().zip(images) {
            let bytes = match image {
                Ok(Some(bytes)) => bytes,
                Ok(None) => { lines.push(format!("{name} has no image.")); continue; }
                Err(error) => { lines.push(format!("{name}'s image could not be loaded: {}", error.message())); continue; }
            };
            let media_type = crate::card_scans::image_type(&bytes).map_or("image/jpeg", |(media_type, _)| media_type);
            let data = base64::engine::general_purpose::STANDARD.encode(&bytes);
            lines.push(format!("Image {} shown: {name}'s", shown.len() + 1));
            if bytes.len() <= MAX_IMAGE_BYTES_FOR_AGENT {
                for_agent.push(json!({ "type": "text", "text": format!("Image {}:", shown.len() + 1) }));
                for_agent.push(json!({ "type": "image", "source": { "type": "base64", "media_type": media_type, "data": data } }));
            }
            shown.push(json!({ "type": media_type, "data": data, "page": "", "caption": name }));
        }
        let count = shown.len();
        if count > 0 {
            self.send(json!({ "images": shown })).await?;
        }
        self.send(json!({ "activity": match count {
            0 => "Found no contact images to show".to_string(),
            1 => "Showed 1 contact’s image".to_string(),
            _ => format!("Showed {count} contacts’ images"),
        } })).await?;
        lines.insert(0, format!("{count} contact images are shown to the user as thumbnails, numbered in this order; clicking one opens it to crop and save on the open contact."));
        let mut content = vec![json!({ "type": "text", "text": lines.join("\n") })];
        content.extend(for_agent);
        Ok(Value::Array(content))
    }

    /// Downloads the images the agent found on the web and shows them in the reply, as thumbnails the user can click
    /// to put on the open contact. Images from refused sites, and ones that cannot be downloaded, are left out.
    async fn show_images(&mut self, input: &Value) -> Result<Value, Stop> {
        let wanted: Vec<(url::Url, String, String)> = input["images"].as_array().into_iter().flatten().filter_map(|entry| {
            let image = crate::web_photos::allowed_image(entry["image"].as_str()?)?;
            let page = crate::web_photos::image_page(entry["page"].as_str(), &image);
            let caption = entry["caption"].as_str().unwrap_or_default().trim().chars().take(200).collect();
            Some((image, page, caption))
        }).take(MAX_SHOWN_IMAGES).collect();
        let asked = input["images"].as_array().map_or(0, Vec::len);
        let downloads: Vec<_> = wanted.into_iter().map(|(image, page, caption)| tokio::spawn(async move {
            (crate::web_photos::download_image(&image).await, image, page, caption)
        })).collect();
        let mut shown = Vec::new();
        let mut for_agent = Vec::new();
        let mut lines = Vec::new();
        for download in downloads {
            let Ok((picture, image, page, caption)) = download.await else { continue };
            let Some(picture) = picture else {
                lines.push(format!("Could not be shown (not downloadable as a JPEG, PNG or WebP image): {image}"));
                continue;
            };
            let data = base64::engine::general_purpose::STANDARD.encode(&picture.bytes);
            lines.push(format!("Image {} shown, from {page}", shown.len() + 1));
            if picture.bytes.len() <= MAX_IMAGE_BYTES_FOR_AGENT {
                for_agent.push(json!({ "type": "text", "text": format!("Image {}:", shown.len() + 1) }));
                for_agent.push(json!({ "type": "image", "source": { "type": "base64", "media_type": picture.media_type, "data": data } }));
            }
            shown.push(json!({ "type": picture.media_type, "data": data, "page": page, "caption": caption }));
        }
        let skipped = asked.saturating_sub(lines.len());
        if skipped > 0 {
            lines.push(format!("{skipped} were left out: images can be shown from public https sites only, not LinkedIn, Facebook, Instagram, X, TikTok or Pinterest, and at most {MAX_SHOWN_IMAGES}."));
        }
        let count = shown.len();
        if count > 0 {
            self.send(json!({ "images": shown })).await?;
        }
        self.send(json!({ "activity": match count {
            0 => "Found no images that could be shown".to_string(),
            1 => "Showed 1 image".to_string(),
            _ => format!("Showed {count} images"),
        } })).await?;
        lines.insert(0, format!("{count} of the images are shown to the user as thumbnails, numbered in this order; clicking one opens it to crop and save on the open contact."));
        let mut content = vec![json!({ "type": "text", "text": lines.join("\n") })];
        content.extend(for_agent);
        Ok(Value::Array(content))
    }

    async fn open(&self, request: reqwest::RequestBuilder, provider: Provider) -> Result<reqwest::Response, Stop> {
        let name = provider.name();
        let response = request.send().await.map_err(|error| {
            let reason = if error.is_timeout() { "it took too long to answer".to_string() } else { error.to_string() };
            Stop::Failed(format!("Could not reach {name}: {reason}"))
        })?;
        if response.status().is_success() {
            return Ok(response);
        }
        let status = response.status();
        let body: Value = response.json().await.unwrap_or(Value::Null);
        Err(Stop::Failed(upstream_error(status, &body, provider).message()))
    }

    /// A turn with Claude. Its content blocks are gathered as they stream, thinking included, since a tool call's
    /// reply must carry them back unchanged.
    async fn claude(&mut self, api_key: &str, model: &str, system: Option<&str>, messages: &[ChatMessage]) -> Result<bool, Stop> {
        let http = &self.state.llm.http;
        let mut tools = crate::contact_queries::tool_definitions();
        tools.push(show_images_tool());
        tools.push(json!({ "type": crate::company_logos::web_search_tool(model), "name": "web_search", "max_uses": MAX_WEB_SEARCHES }));
        if let Some(fetch) = crate::company_logos::web_fetch_tool(model) {
            tools.push(json!({ "type": fetch, "name": "web_fetch", "max_uses": MAX_WEB_FETCHES }));
        }
        let mut conversation = match claude_messages(messages) { Value::Array(messages) => messages, _ => Vec::new() };
        for _ in 0..MAX_AGENT_ROUNDS {
            let mut body = json!({ "model": model, "max_tokens": MAX_TOKENS, "messages": conversation, "stream": true, "tools": tools });
            if is_newer_claude(model) {
                body["thinking"] = json!({ "type": "adaptive" });
            }
            if let Some(system) = system {
                body["system"] = json!(system);
            }
            let request = anthropic_request(http, reqwest::Method::POST, "/messages", api_key).timeout(CHAT_TIMEOUT);
            let request = with_fallbacks(request, &mut body, model).json(&body);
            let mut response = self.open(request, Provider::Anthropic).await?;

            let mut events = StreamEvents::default();
            let mut round = ClaudeRound::default();
            let mut round_started = false;
            while let Some(chunk) = response.chunk().await.map_err(|error| Stop::Failed(format!("Claude stopped answering: {error}")))? {
                for data in events.push(&chunk) {
                    let Ok(event) = serde_json::from_str::<Value>(&data) else { continue };
                    let text = round.read(&event).map_err(Stop::Failed)?;
                    self.write(&text, &mut round_started).await?;
                    for activity in std::mem::take(&mut round.activities) {
                        self.send(json!({ "activity": activity })).await?;
                    }
                }
            }
            match round.stop_reason.as_str() {
                "tool_use" => {
                    let blocks = round.content();
                    let mut results = Vec::new();
                    for block in blocks.iter().filter(|block| block["type"] == "tool_use") {
                        let answer = self.run_tool(block["name"].as_str().unwrap_or_default(), &block["input"]).await?;
                        results.push(json!({ "type": "tool_result", "tool_use_id": block["id"], "content": answer }));
                    }
                    conversation.push(json!({ "role": "assistant", "content": blocks }));
                    conversation.push(json!({ "role": "user", "content": results }));
                }
                // A long web search pauses the reply: sending it back lets Claude carry on.
                "pause_turn" => conversation.push(json!({ "role": "assistant", "content": round.content() })),
                "refusal" => return Err(Stop::Failed("Claude declined to answer this.".into())),
                "max_tokens" => return Ok(true),
                _ => return Ok(false),
            }
        }
        Err(Stop::Failed("The AI agent took too many steps to answer. Try asking more simply.".into()))
    }

    /// A turn with ChatGPT, whose tool calls stream in pieces by their index.
    async fn chatgpt(&mut self, api_key: &str, model: &str, system: Option<&str>, messages: &[ChatMessage]) -> Result<bool, Stop> {
        let http = &self.state.llm.http;
        let tools: Vec<Value> = crate::contact_queries::tool_definitions().into_iter().map(|tool| json!({
            "type": "function",
            "function": { "name": tool["name"], "description": tool["description"], "parameters": tool["input_schema"] },
        })).collect();
        let mut conversation = openai_messages(system, messages);
        for _ in 0..MAX_AGENT_ROUNDS {
            let body = json!({ "model": model, "messages": conversation, "stream": true, "tools": tools });
            let request = http.post(format!("{OPENAI_API}/chat/completions")).bearer_auth(api_key).timeout(CHAT_TIMEOUT).json(&body);
            let mut response = self.open(request, Provider::Openai).await?;

            let mut events = StreamEvents::default();
            let mut round = ChatgptRound::default();
            let mut round_started = false;
            while let Some(chunk) = response.chunk().await.map_err(|error| Stop::Failed(format!("ChatGPT stopped answering: {error}")))? {
                for data in events.push(&chunk) {
                    let Ok(event) = serde_json::from_str::<Value>(&data) else { continue };
                    let text = round.read(&event).map_err(Stop::Failed)?;
                    self.write(&text, &mut round_started).await?;
                }
            }
            match round.finish.as_str() {
                "tool_calls" => {
                    conversation.push(round.assistant_message());
                    for (id, name, arguments) in round.calls.values() {
                        let input = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
                        let answer = self.run_tool(name, &input).await?;
                        // ChatGPT takes only text from a tool: the text parts of an answer that has images too.
                        let answer = match &answer {
                            Value::String(text) => text.clone(),
                            Value::Array(parts) => parts.iter().filter(|part| part["type"] == "text")
                                .filter_map(|part| part["text"].as_str()).collect::<Vec<_>>().join("\n"),
                            other => other.to_string(),
                        };
                        conversation.push(json!({ "role": "tool", "tool_call_id": id, "content": answer }));
                    }
                }
                "length" => return Ok(true),
                _ => return Ok(false),
            }
        }
        Err(Stop::Failed("The AI agent took too many steps to answer. Try asking more simply.".into()))
    }
}

/// One reply from Claude, gathered from its stream: every content block, thinking included, as a tool call's reply
/// must carry them back unchanged.
#[derive(Default)]
struct ClaudeRound {
    blocks: Vec<Value>,
    /// A tool call's input, which streams as pieces of JSON, by its block's index.
    inputs: BTreeMap<usize, String>,
    stop_reason: String,
    /// What Claude did on the web, for the user to see, such as "Searched the web for “Ada Lovelace”".
    activities: Vec<String>,
}

impl ClaudeRound {
    /// Takes in one stream event, giving the reply's text that it adds, if any.
    fn read(&mut self, event: &Value) -> Result<String, String> {
        let index = event["index"].as_u64().unwrap_or(0) as usize;
        match event["type"].as_str() {
            Some("content_block_start") => {
                if self.blocks.len() <= index {
                    self.blocks.resize(index + 1, Value::Null);
                }
                self.blocks[index] = event["content_block"].clone();
            }
            Some("content_block_delta") => {
                let delta = &event["delta"];
                let Some(block) = self.blocks.get_mut(index) else { return Ok(String::new()) };
                match delta["type"].as_str() {
                    Some("text_delta") => {
                        let text = delta["text"].as_str().unwrap_or_default();
                        append(block, "text", text);
                        return Ok(text.to_string());
                    }
                    Some("thinking_delta") => append(block, "thinking", delta["thinking"].as_str().unwrap_or_default()),
                    Some("signature_delta") => block["signature"] = delta["signature"].clone(),
                    Some("citations_delta") => {
                        if !block["citations"].is_array() {
                            block["citations"] = json!([]);
                        }
                        if let Some(citations) = block["citations"].as_array_mut() {
                            citations.push(delta["citation"].clone());
                        }
                    }
                    Some("input_json_delta") => self.inputs.entry(index).or_default().push_str(delta["partial_json"].as_str().unwrap_or_default()),
                    _ => {}
                }
            }
            Some("content_block_stop") => {
                if let (Some(block), Some(input)) = (self.blocks.get_mut(index), self.inputs.remove(&index)) {
                    block["input"] = serde_json::from_str(&input).unwrap_or_else(|_| json!({}));
                }
                if let Some(block) = self.blocks.get(index).filter(|block| block["type"] == "server_tool_use") {
                    let input = &block["input"];
                    match block["name"].as_str() {
                        Some("web_search") => self.activities.push(format!("Searched the web for “{}”", input["query"].as_str().unwrap_or_default())),
                        Some("web_fetch") => {
                            let address = input["url"].as_str().unwrap_or_default();
                            let site = url::Url::parse(address).ok().and_then(|url| url.host_str().map(str::to_string)).unwrap_or_else(|| address.to_string());
                            self.activities.push(format!("Opened a page on {site}"));
                        }
                        _ => {}
                    }
                }
            }
            Some("message_delta") => {
                if let Some(reason) = event["delta"]["stop_reason"].as_str() {
                    self.stop_reason = reason.to_string();
                }
            }
            Some("error") => return Err(format!("Claude: {}", event["error"]["message"].as_str().unwrap_or("it stopped answering"))),
            _ => {}
        }
        Ok(String::new())
    }

    /// The reply's content as it is sent back with the tools' answers. Empty text blocks are refused there.
    fn content(self) -> Vec<Value> {
        self.blocks.into_iter()
            .filter(|block| !block.is_null() && !(block["type"] == "text" && block["text"].as_str().is_none_or(str::is_empty)))
            .collect()
    }
}

/// One reply from ChatGPT, gathered from its stream; its tool calls stream in pieces by their index.
#[derive(Default)]
struct ChatgptRound {
    text: String,
    /// Each tool call's id, function name, and arguments (JSON text).
    calls: BTreeMap<u64, (String, String, String)>,
    finish: String,
}

impl ChatgptRound {
    fn read(&mut self, event: &Value) -> Result<String, String> {
        if let Some(message) = event["error"]["message"].as_str() {
            return Err(format!("ChatGPT: {message}"));
        }
        let choice = &event["choices"][0];
        let delta = &choice["delta"];
        if delta["refusal"].is_string() {
            return Err("ChatGPT declined to answer this.".into());
        }
        for call in delta["tool_calls"].as_array().into_iter().flatten() {
            let entry = self.calls.entry(call["index"].as_u64().unwrap_or(0)).or_default();
            if let Some(id) = call["id"].as_str() { entry.0 = id.to_string(); }
            if let Some(name) = call["function"]["name"].as_str() { entry.1.push_str(name); }
            if let Some(arguments) = call["function"]["arguments"].as_str() { entry.2.push_str(arguments); }
        }
        if let Some(reason) = choice["finish_reason"].as_str() {
            self.finish = reason.to_string();
        }
        let text = delta["content"].as_str().unwrap_or_default();
        self.text.push_str(text);
        Ok(text.to_string())
    }

    /// The reply as it goes back into the conversation, ahead of the tools' answers.
    fn assistant_message(&self) -> Value {
        let tool_calls: Vec<Value> = self.calls.values().map(|(id, name, arguments)| json!({
            "id": id, "type": "function", "function": { "name": name, "arguments": arguments },
        })).collect();
        json!({ "role": "assistant", "content": if self.text.is_empty() { Value::Null } else { json!(self.text) }, "tool_calls": tool_calls })
    }
}

/// Adds streamed text to a field of a content block.
fn append(block: &mut Value, field: &str, text: &str) {
    let joined = format!("{}{text}", block[field].as_str().unwrap_or_default());
    block[field] = json!(joined);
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
    fn gathers_claude_tool_calls_with_their_thinking() {
        let events = [
            json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "thinking", "thinking": "", "signature": "" } }),
            json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "thinking_delta", "thinking": "" } }),
            json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "signature_delta", "signature": "sig" } }),
            json!({ "type": "content_block_stop", "index": 0 }),
            json!({ "type": "content_block_start", "index": 1, "content_block": { "type": "text", "text": "" } }),
            json!({ "type": "content_block_delta", "index": 1, "delta": { "type": "text_delta", "text": "Looking" } }),
            json!({ "type": "content_block_stop", "index": 1 }),
            json!({ "type": "content_block_start", "index": 2, "content_block": { "type": "tool_use", "id": "t1", "name": "query_contacts", "input": {} } }),
            json!({ "type": "content_block_delta", "index": 2, "delta": { "type": "input_json_delta", "partial_json": "{\"group_by\": " } }),
            json!({ "type": "content_block_delta", "index": 2, "delta": { "type": "input_json_delta", "partial_json": "\"company\"}" } }),
            json!({ "type": "content_block_stop", "index": 2 }),
            json!({ "type": "message_delta", "delta": { "stop_reason": "tool_use" } }),
        ];
        let mut round = ClaudeRound::default();
        let text: String = events.iter().map(|event| round.read(event).unwrap()).collect();
        assert_eq!(text, "Looking");
        assert_eq!(round.stop_reason, "tool_use");
        let content = round.content();
        assert_eq!(content[0], json!({ "type": "thinking", "thinking": "", "signature": "sig" }));
        assert_eq!(content[2]["input"], json!({ "group_by": "company" }));
        assert!(ClaudeRound::default().read(&json!({ "type": "error", "error": { "message": "Overloaded" } })).is_err());
    }

    #[test]
    fn reports_web_searches_and_keeps_citations() {
        let events = [
            json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "server_tool_use", "id": "s1", "name": "web_search", "input": {} } }),
            json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "input_json_delta", "partial_json": "{\"query\": \"Ada Lovelace\"}" } }),
            json!({ "type": "content_block_stop", "index": 0 }),
            json!({ "type": "content_block_start", "index": 1, "content_block": { "type": "web_search_tool_result", "tool_use_id": "s1", "content": [] } }),
            json!({ "type": "content_block_stop", "index": 1 }),
            json!({ "type": "content_block_start", "index": 2, "content_block": { "type": "text", "text": "" } }),
            json!({ "type": "content_block_delta", "index": 2, "delta": { "type": "citations_delta", "citation": { "type": "web_search_result_location", "url": "https://example.org/" } } }),
            json!({ "type": "content_block_delta", "index": 2, "delta": { "type": "text_delta", "text": "Found her." } }),
            json!({ "type": "content_block_stop", "index": 2 }),
            json!({ "type": "message_delta", "delta": { "stop_reason": "pause_turn" } }),
        ];
        let mut round = ClaudeRound::default();
        for event in &events {
            round.read(event).unwrap();
        }
        assert_eq!(round.activities, vec!["Searched the web for “Ada Lovelace”"]);
        let content = round.content();
        assert_eq!(content.len(), 3);
        assert_eq!(content[2]["citations"][0]["url"], "https://example.org/");
    }

    #[test]
    fn gathers_chatgpt_tool_calls() {
        let events = [
            json!({ "choices": [{ "delta": { "tool_calls": [{ "index": 0, "id": "c1", "function": { "name": "get_contact", "arguments": "{\"id\":" } }] } }] }),
            json!({ "choices": [{ "delta": { "tool_calls": [{ "index": 0, "function": { "arguments": "\"7\"}" } }] } }] }),
            json!({ "choices": [{ "delta": {}, "finish_reason": "tool_calls" }] }),
        ];
        let mut round = ChatgptRound::default();
        for event in &events {
            assert_eq!(round.read(event).unwrap(), "");
        }
        assert_eq!(round.finish, "tool_calls");
        let message = round.assistant_message();
        assert_eq!(message["content"], Value::Null);
        assert_eq!(message["tool_calls"][0]["function"], json!({ "name": "get_contact", "arguments": "{\"id\":\"7\"}" }));
    }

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

}
