//! Microsoft sign-in for a desktop public client: authorization code flow with PKCE against the `common` authority,
//! a loopback redirect URI, and a refresh token kept in an owner-only file in the app's data folder.

use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use axum::extract::{Query, State};
use axum::http::{header, HeaderMap};
use axum::response::{IntoResponse, Redirect, Response};
use axum::Json;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::sync::Mutex;

use crate::server::{ApiError, AppState};

/// Better Contacts' own multi-tenant Entra app registration. Users never see or enter it.
const BETTER_CONTACTS_CLIENT_ID: &str = "425356f9-aa68-4a92-aacb-b768fee3a8b9";
const SCOPES: &str = "https://graph.microsoft.com/Contacts.ReadWrite https://graph.microsoft.com/Mail.Read \
                      https://graph.microsoft.com/User.ReadWrite offline_access openid profile";
/// Sign-ins not finished within this time are forgotten.
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(15 * 60);
/// Access tokens this close to expiry are refreshed before use.
const EXPIRY_MARGIN: Duration = Duration::from_secs(120);

#[derive(Clone, Default, Serialize, Deserialize)]
struct Account {
    name: Option<String>,
    username: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct StoredSession {
    account: Account,
    refresh_token: String,
}

struct Session {
    stored: StoredSession,
    access_token: Option<(String, Instant)>,
}

struct PendingSignIn {
    verifier: String,
    redirect_uri: String,
    started: Instant,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    expires_in: u64,
    refresh_token: Option<String>,
    id_token: Option<String>,
}

enum TokenError {
    /// Microsoft refused the grant: the user must sign in again.
    Rejected(String),
    Unavailable(String),
}

pub struct Auth {
    client_id: String,
    authority: String,
    port: u16,
    store_path: PathBuf,
    http: reqwest::Client,
    pending: std::sync::Mutex<HashMap<String, PendingSignIn>>,
    session: Mutex<Option<Session>>,
}

impl Auth {
    /// `AZURE_CLIENT_ID` and `AZURE_TENANT_ID` override the built-in registration for development or managed use.
    pub fn new(data_dir: PathBuf, port: u16, http: reqwest::Client) -> Self {
        let client_id = std::env::var("AZURE_CLIENT_ID")
            .ok()
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| BETTER_CONTACTS_CLIENT_ID.to_string());
        let tenant = std::env::var("AZURE_TENANT_ID")
            .ok()
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| "common".to_string());
        let store_path = data_dir.join("microsoft-sign-in.json");
        let stored = fs::read(&store_path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<StoredSession>(&bytes).ok());
        // Earlier versions kept an MSAL token cache here; it is no longer read and should not linger.
        let _ = fs::remove_file(data_dir.join("msal-token-cache.json"));
        Self {
            client_id,
            authority: format!("https://login.microsoftonline.com/{tenant}/oauth2/v2.0"),
            port,
            store_path,
            http,
            pending: Default::default(),
            session: Mutex::new(stored.map(|stored| Session { stored, access_token: None })),
        }
    }

    pub async fn access_token(&self) -> Result<String, ApiError> {
        let mut session = self.session.lock().await;
        let Some(current) = session.as_mut() else {
            return Err(ApiError::NotSignedIn);
        };
        if let Some((token, expires)) = &current.access_token {
            if Instant::now() + EXPIRY_MARGIN < *expires {
                return Ok(token.clone());
            }
        }
        let refresh_token = current.stored.refresh_token.clone();
        match self.redeem(&[("grant_type", "refresh_token"), ("refresh_token", &refresh_token)]).await {
            Ok(tokens) => {
                current.access_token = Some((tokens.access_token.clone(), Instant::now() + Duration::from_secs(tokens.expires_in)));
                if let Some(rotated) = tokens.refresh_token {
                    current.stored.refresh_token = rotated;
                    if let Err(error) = self.save(&current.stored) {
                        eprintln!("Could not save the Microsoft sign-in: {error}");
                    }
                }
                Ok(tokens.access_token)
            }
            Err(TokenError::Rejected(reason)) => {
                eprintln!("Microsoft ended the sign-in: {reason}");
                *session = None;
                let _ = fs::remove_file(&self.store_path);
                Err(ApiError::NotSignedIn)
            }
            Err(TokenError::Unavailable(reason)) => Err(ApiError::Internal(reason)),
        }
    }

    async fn redeem(&self, grant: &[(&str, &str)]) -> Result<TokenResponse, TokenError> {
        let mut form = vec![("client_id", self.client_id.as_str()), ("scope", SCOPES)];
        form.extend_from_slice(grant);
        let response = self
            .http
            .post(format!("{}/token", self.authority))
            .form(&form)
            .send()
            .await
            .map_err(|error| TokenError::Unavailable(format!("Could not reach Microsoft sign-in: {error}")))?;
        let status = response.status();
        let body: Value = response.json().await.unwrap_or(Value::Null);
        if status.is_success() {
            return serde_json::from_value(body)
                .map_err(|error| TokenError::Unavailable(format!("Unexpected Microsoft sign-in response: {error}")));
        }
        let reason = body["error_description"].as_str().or(body["error"].as_str()).unwrap_or("unknown error").to_string();
        if status.is_client_error() {
            Err(TokenError::Rejected(reason))
        } else {
            Err(TokenError::Unavailable(format!("Microsoft sign-in is unavailable ({status}): {reason}")))
        }
    }

    fn save(&self, stored: &StoredSession) -> std::io::Result<()> {
        let directory = self.store_path.parent().expect("sign-in file has a folder");
        fs::create_dir_all(directory)?;
        let temporary = self.store_path.with_extension("json.tmp");
        let mut options = fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
            fs::set_permissions(directory, fs::Permissions::from_mode(0o700))?;
            options.mode(0o600);
        }
        options.open(&temporary)?.write_all(&serde_json::to_vec(stored)?)?;
        fs::rename(temporary, &self.store_path)
    }
}

fn random_token() -> String {
    URL_SAFE_NO_PAD.encode(rand::random::<[u8; 32]>())
}

/// Reads the display name and sign-in name from the ID token Microsoft just issued over TLS.
fn account_from(id_token: Option<&str>) -> Account {
    let claims = id_token
        .and_then(|token| token.split('.').nth(1))
        .and_then(|payload| URL_SAFE_NO_PAD.decode(payload.trim_end_matches('=')).ok())
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .unwrap_or(Value::Null);
    let text = |key: &str| claims[key].as_str().map(str::to_string);
    Account { name: text("name"), username: text("preferred_username").or_else(|| text("email")).or_else(|| text("upn")) }
}

fn back_to_sign_in(message: &str) -> Response {
    Redirect::to(&format!("/?signInError={}", urlencoding::encode(message))).into_response()
}

#[derive(Deserialize)]
pub struct LoginQuery {
    account: Option<String>,
}

/// `GET /auth/login` sends the browser to Microsoft. `?account=choose` shows Microsoft's account picker instead of
/// reusing the account the webview is already signed in with.
pub async fn login(State(state): State<AppState>, headers: HeaderMap, Query(query): Query<LoginQuery>) -> Response {
    let auth = &state.auth;
    // Return to whichever loopback port the window uses (the Vite dev server proxies to this one in development).
    // Entra accepts any port on a localhost redirect URI for desktop apps.
    let port = headers
        .get(header::HOST)
        .and_then(|host| host.to_str().ok())
        .and_then(|host| host.rsplit_once(':'))
        .and_then(|(_, port)| port.parse::<u16>().ok())
        .unwrap_or(auth.port);
    let redirect_uri = format!("http://localhost:{port}/auth/callback");
    let verifier = random_token();
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let sign_in_state = random_token();

    let mut url = url::Url::parse(&format!("{}/authorize", auth.authority)).expect("valid authority URL");
    url.query_pairs_mut()
        .append_pair("client_id", &auth.client_id)
        .append_pair("response_type", "code")
        .append_pair("response_mode", "query")
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("scope", SCOPES)
        .append_pair("state", &sign_in_state)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256");
    if query.account.as_deref() == Some("choose") {
        url.query_pairs_mut().append_pair("prompt", "select_account");
    }

    let mut pending = auth.pending.lock().unwrap();
    pending.retain(|_, sign_in| sign_in.started.elapsed() < SIGN_IN_TIMEOUT);
    pending.insert(sign_in_state, PendingSignIn { verifier, redirect_uri, started: Instant::now() });
    Redirect::to(url.as_str()).into_response()
}

#[derive(Deserialize)]
pub struct CallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
}

pub async fn callback(State(state): State<AppState>, Query(query): Query<CallbackQuery>) -> Response {
    let auth = &state.auth;
    if let Some(error) = query.error {
        let detail = query.error_description.unwrap_or_default();
        eprintln!("Microsoft sign-in failed: {error}: {detail}");
        return back_to_sign_in(&if error == "access_denied" && !detail.contains("AADSTS") {
            "Sign-in was cancelled.".to_string()
        } else {
            let reason = detail.lines().next().filter(|line| !line.is_empty()).unwrap_or(&error);
            format!("Microsoft could not sign you in. {reason}")
        });
    }
    let pending = query.state.and_then(|key| auth.pending.lock().unwrap().remove(&key));
    let (Some(code), Some(pending)) = (query.code, pending) else {
        return back_to_sign_in("That sign-in expired or was started in another window. Please sign in again.");
    };
    let grant = [
        ("grant_type", "authorization_code"),
        ("code", code.as_str()),
        ("redirect_uri", pending.redirect_uri.as_str()),
        ("code_verifier", pending.verifier.as_str()),
    ];
    match auth.redeem(&grant).await {
        Ok(tokens) => {
            let Some(refresh_token) = tokens.refresh_token else {
                return back_to_sign_in("Microsoft did not allow Better Contacts to stay signed in. Please try again.");
            };
            let stored = StoredSession { account: account_from(tokens.id_token.as_deref()), refresh_token };
            if let Err(error) = auth.save(&stored) {
                eprintln!("Could not save the Microsoft sign-in: {error}");
            }
            let access_token = Some((tokens.access_token, Instant::now() + Duration::from_secs(tokens.expires_in)));
            *auth.session.lock().await = Some(Session { stored, access_token });
            Redirect::to("/").into_response()
        }
        Err(TokenError::Rejected(reason) | TokenError::Unavailable(reason)) => {
            eprintln!("Microsoft sign-in failed: {reason}");
            back_to_sign_in(&format!("Microsoft could not sign you in. {}", reason.lines().next().unwrap_or("")))
        }
    }
}

pub async fn status(State(state): State<AppState>) -> Response {
    let session = state.auth.session.lock().await;
    let account = session.as_ref().map(|current| current.stored.account.clone());
    Json(json!({
        "loggedIn": account.is_some(),
        "name": account.as_ref().and_then(|account| account.name.clone()),
        "username": account.and_then(|account| account.username),
    }))
    .into_response()
}

pub async fn logout(State(state): State<AppState>) -> Result<Response, ApiError> {
    *state.auth.session.lock().await = None;
    match fs::remove_file(&state.auth.store_path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(ApiError::Internal(format!("Could not remove the saved sign-in: {error}"))),
    }
    Ok(Json(json!({ "ok": true })).into_response())
}
