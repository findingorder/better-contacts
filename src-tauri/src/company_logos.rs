//! `GET /api/photos/logo?domains=…`: a company's logo, for a contact with a company name but no image of their own.
//!
//! The logo is the icon the company publishes on its own website: the high-resolution `apple-touch-icon` where there
//! is one, otherwise the largest PNG, JPEG, or WebP icon its home page links to. Only the company's site is asked, no
//! logo service. The domains come from the contact's business home page and work email addresses; free email
//! providers and placeholder domains are skipped, since their logo is not the contact's company.
//!
//! Sites that block automated requests (many large companies do) give no icon, so the company's official logo on
//! Wikimedia Commons, as Wikidata records it, is used instead. A built-in directory (`data/company-sites.tsv`, built
//! from Wikidata by `scripts/build-company-sites.py`) holds the website and logo file of about ten thousand listed
//! companies, so a contact with only a company name still gets its logo, without asking the AI agent.
//!
//! When none of the contact's addresses gives a company domain, and the directory does not know the company, and the
//! request asks (`ai=1`, sent only when the
//! person chooses Find image, since it costs them), the AI agent chosen in Settings is asked for the official website
//! of the company by name. Only the company name is sent. Claude may search the web for it; ChatGPT answers from what
//! it knows. The domain it names is checked like any other before its site is fetched.
//!
//! Fetching a site the page names could reach machines on the local network, so only public host names are fetched:
//! no IP addresses, no local names, and no host whose address is private, checked again on every redirect.

use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{Query, State};
use axum::http::{header, HeaderName, StatusCode};
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::card_scans::image_type;
use crate::llm::{anthropic_request, send, with_fallbacks, Provider, OPENAI_API};
use crate::server::{no_store, ApiError, ApiResult, AppState};

pub(crate) const MAX_PAGE_BYTES: usize = 1_000_000;
pub(crate) const MAX_ICON_BYTES: usize = 2_000_000;
/// Icons tried per site before giving up: a site may link several that are missing or not images.
const MAX_CANDIDATES: usize = 4;

pub(crate) const PHOTO_SOURCE: HeaderName = HeaderName::from_static("x-photo-source");
pub(crate) const PHOTO_PAGE: HeaderName = HeaderName::from_static("x-photo-page");
pub(crate) const PHOTO_FOR: HeaderName = HeaderName::from_static("x-photo-for");

/// Addresses at these belong to people, not to a company with a logo.
const FREE_EMAIL_DOMAINS: &[&str] = &[
    "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "ymail.com",
    "rocketmail.com", "icloud.com", "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "pm.me", "gmx.com",
    "gmx.net", "gmx.de", "web.de", "mail.com", "zoho.com", "yandex.com", "yandex.ru", "fastmail.com", "hey.com",
    "comcast.net", "verizon.net", "att.net", "sbcglobal.net", "btinternet.com", "orange.fr", "free.fr", "qq.com",
    "163.com", "126.com", "naver.com", "hushmail.com", "tutanota.com", "duck.com",
];

/// A client that will not follow a redirect to a local or private host.
static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        // Wikimedia asks clients to name themselves and what they are, and limits ones that do not.
        .user_agent(concat!("BetterContacts/", env!("CARGO_PKG_VERSION"), " (desktop contacts app; looks up company logos and photos)"))
        .timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 || !attempt.url().host_str().is_some_and(is_public_name) || attempt.url().scheme() != "https" {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }))
        .build()
        .expect("the logo HTTP client builds")
});

#[derive(Deserialize)]
pub struct LogoQuery {
    #[serde(default)]
    domains: String,
    /// The company's name, for asking the AI agent when no domain gives a logo.
    #[serde(default)]
    company: String,
    /// Whether the AI agent may be asked; only when the person chose Find image.
    #[serde(default)]
    ai: Option<u8>,
}

pub async fn logo(State(state): State<AppState>, Query(query): Query<LogoQuery>) -> ApiResult {
    let mut domains: Vec<String> = Vec::new();
    for domain in query.domains.split(',').filter_map(company_domain) {
        if !domains.contains(&domain) {
            domains.push(domain);
        }
    }
    domains.truncate(3);
    let company = query.company.trim();
    // The company name's website from the directory too: a work email domain is not always the company's website
    // (Southwest Airlines staff write from wnco.com, which has no website at all). Tried first when none of the
    // contact's domains is a listed company's site, so a dead one does not hold the lookup up.
    if let Some(domain) = directory().domain_for(company) {
        if !domains.contains(&domain) {
            if domains.iter().any(|known| directory().has_site(known)) {
                domains.push(domain);
            } else {
                domains.insert(0, domain);
            }
        }
    }
    let mut tried = Vec::new();
    for domain in domains {
        if let Some(response) = logo_response(&state, &domain).await {
            return Ok(response);
        }
        tried.push(domain);
    }
    // Only when the person chose Find image: the AI agent, asked for the company's website from its name.
    if query.ai == Some(1) && !company.is_empty() && company.chars().count() <= 200 {
        if let Some(domain) = ai_company_domain(&state, company).await? {
            if !tried.contains(&domain) {
                if let Some(response) = logo_response(&state, &domain).await {
                    return Ok(response);
                }
            }
        }
    }
    Err(ApiError::Failed(StatusCode::NOT_FOUND, "No logo found."))
}

/// The logo for one company domain, from its website or else the directory or a local update, as an image response.
async fn logo_response(state: &AppState, domain: &str) -> Option<Response> {
    let (site, small) = match site_logo(domain).await {
        Ok(Some((found, true))) => (None, Some(found)),
        Ok(Some((found, false))) => (Some(found), None),
        Ok(None) => (None, None),
        Err(reason) => {
            eprintln!("Could not get the icon on {domain}'s website: {reason}");
            (None, None)
        }
    };
    // A full-size site icon, else the known logo, else a small site icon rather than nothing.
    let found = match site {
        Some(found) => Ok(Some(found)),
        None => match known_logo(state, domain).await {
            Ok(None) => Ok(small),
            Err(reason) if small.is_some() => {
                eprintln!("Could not get the logo of {domain}: {reason}");
                Ok(small)
            }
            other => other,
        },
    };
    match found {
        Ok(Some((bytes, content_type, page))) => {
            let headers = [
                (header::CONTENT_TYPE, content_type.to_string()),
                (header::CACHE_CONTROL, "no-store".to_string()),
                (PHOTO_SOURCE, "logo".to_string()),
                (PHOTO_PAGE, page),
                (PHOTO_FOR, domain.to_string()),
            ];
            Some((headers, bytes).into_response())
        }
        Ok(None) => None,
        Err(reason) => {
            eprintln!("Could not get the logo of {domain}: {reason}");
            None
        }
    }
}

/// The built-in directory of listed companies: website and Commons logo file, found by name or by domain.
struct Directory {
    /// Normalized name to domain; names used by companies with different websites are left out.
    domains: HashMap<String, String>,
    /// Domain to the logo's file name on Wikimedia Commons.
    logos: HashMap<String, String>,
}

static DIRECTORY: LazyLock<Directory> = LazyLock::new(|| Directory::parse(include_str!("../data/company-sites.tsv")));

fn directory() -> &'static Directory {
    &DIRECTORY
}

impl Directory {
    fn parse(text: &str) -> Self {
        let mut domains: HashMap<String, Option<String>> = HashMap::new();
        let mut logos = HashMap::new();
        for line in text.lines().filter(|line| !line.starts_with('#')) {
            let mut fields = line.split('\t');
            let (Some(domain), Some(logo)) = (fields.next(), fields.next()) else { continue };
            if !logo.is_empty() {
                logos.entry(domain.to_string()).or_insert_with(|| logo.to_string());
            }
            for name in fields.map(normalized_company).filter(|name| !name.is_empty()) {
                domains
                    .entry(name)
                    .and_modify(|known| if known.as_deref() != Some(domain) { *known = None })
                    .or_insert_with(|| Some(domain.to_string()));
            }
        }
        let domains = domains.into_iter().filter_map(|(name, domain)| Some((name, domain?))).collect();
        Self { domains, logos }
    }

    fn domain_for(&self, company: &str) -> Option<String> {
        self.domains.get(&normalized_company(company)).cloned()
    }

    /// Whether the domain is a listed company's website.
    fn has_site(&self, domain: &str) -> bool {
        self.logos.contains_key(domain) || self.domains.values().any(|site| site == domain)
    }

    fn logo_for(&self, domain: &str) -> Option<&str> {
        self.logos.get(domain).map(String::as_str)
    }
}

/// Logos updated in the field with Find newer logo, by domain: a Commons file name, or an image's address. They take
/// the place of the built-in directory's, and are kept in `logo-updates.json` in the app's data folder.
static UPDATES: LazyLock<Mutex<Option<HashMap<String, String>>>> = LazyLock::new(Default::default);

fn updates_file(state: &AppState) -> std::path::PathBuf {
    state.llm.data_dir().join("logo-updates.json")
}

fn updated_logo(state: &AppState, domain: &str) -> Option<String> {
    let mut updates = UPDATES.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let updates = updates.get_or_insert_with(|| {
        std::fs::read(updates_file(state)).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
    });
    updates.get(domain).cloned()
}

fn save_updated_logo(state: &AppState, domain: &str, logo: &str) {
    let _ = updated_logo(state, domain);
    let mut updates = UPDATES.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let updates = updates.get_or_insert_with(HashMap::new);
    updates.insert(domain.to_string(), logo.to_string());
    let path = updates_file(state);
    let saved = serde_json::to_vec_pretty(updates).map_err(std::io::Error::other).and_then(|bytes| {
        if let Some(folder) = path.parent() {
            std::fs::create_dir_all(folder)?;
        }
        std::fs::write(&path, bytes)
    });
    if let Err(error) = saved {
        eprintln!("Could not save the updated logo of {domain}: {error}");
    }
}

/// The logo to use for a domain: one updated in the field, or the directory's.
fn logo_file(state: &AppState, domain: &str) -> Option<String> {
    updated_logo(state, domain).or_else(|| directory().logo_for(domain).map(str::to_string))
}

/// A company name as the directory compares names: lower case, punctuation dropped (but `&`, as in AT&T), and
/// without a leading "The" or trailing legal forms such as "Inc." or "Ltd".
pub(crate) fn normalized_company(name: &str) -> String {
    const LEGAL_FORMS: &[&str] = &[
        "inc", "incorporated", "corp", "corporation", "co", "company", "ltd", "limited", "plc", "llc", "lp", "llp",
        "sa", "ag", "nv", "se", "spa", "gmbh", "bv", "ab", "asa", "oyj", "as", "kk", "bhd", "tbk", "pte", "pty",
    ];
    // Dots are dropped rather than spaced, so "S.A." is the legal form "sa" and "Amazon.com" one word.
    let cleaned: String = name.to_lowercase().chars().filter(|c| *c != '.')
        .map(|c| if c.is_alphanumeric() || c == '&' { c } else { ' ' }).collect();
    let mut words: Vec<&str> = cleaned.split_whitespace().collect();
    if words.len() > 1 && words[0] == "the" {
        words.remove(0);
    }
    while words.len() > 1 && words.last().is_some_and(|word| LEGAL_FORMS.contains(word)) {
        words.pop();
    }
    words.join(" ")
}

pub(crate) type FoundLogo = (Vec<u8>, &'static str, String);

/// The company's logo as the directory, or an update made in the field, names it.
async fn known_logo(state: &AppState, domain: &str) -> Result<Option<FoundLogo>, String> {
    match logo_file(state, domain) {
        Some(logo) if logo.starts_with("https://") => image_at(&logo).await,
        Some(file) => commons_logo(&file).await,
        None => Ok(None),
    }
}

/// An image at an address, checked to be one and large enough for an avatar.
pub(crate) async fn image_at(address: &str) -> Result<Option<FoundLogo>, String> {
    let url = url::Url::parse(address).map_err(|error| error.to_string())?;
    let Some((bytes, _)) = fetch(&url, Limit::Refuse(MAX_ICON_BYTES)).await? else { return Ok(None) };
    Ok(match image_type(&bytes) {
        Some((content_type, _)) if !too_small(&bytes) => Some((bytes, content_type, url.origin().ascii_serialization())),
        _ => None,
    })
}

/// A logo file on Wikimedia Commons, rendered as a PNG large enough to crop an icon out of a wide logo sharply.
async fn commons_logo(file: &str) -> Result<Option<FoundLogo>, String> {
    let encoded = urlencoding::encode(&file.replace(' ', "_")).into_owned();
    let image = url::Url::parse(&format!("https://commons.wikimedia.org/wiki/Special:FilePath/{encoded}?width=1280"))
        .map_err(|error| error.to_string())?;
    let Some((bytes, _)) = fetch(&image, Limit::Refuse(MAX_ICON_BYTES)).await? else { return Ok(None) };
    let Some((content_type, _)) = image_type(&bytes) else { return Ok(None) };
    Ok(Some((bytes, content_type, format!("https://commons.wikimedia.org/wiki/File:{encoded}"))))
}

const DRAW_INSTRUCTIONS: &str = "You draw company logos as SVG for a contacts app's avatars. Search the web for what the \
company's current official logo looks like: its shapes, colors and any icon or symbol. Then draw it. If the logo has an \
icon or symbol, draw the icon alone first, then the full logo; otherwise draw the logo, and a compact square version. \
Give two or three drawings in all. Each must be a complete SVG with a viewBox, using only shapes, paths, gradients and \
text, with no scripts, no external images, links or fonts, and a transparent background. Reply with only JSON: \
{\"logos\": [{\"label\": \"Icon\", \"svg\": \"<svg ...>...</svg>\"}]}. If you cannot find what the logo looks \
like, reply {\"logos\": []}.";

/// The most an AI drawing may be.
const MAX_SVG_BYTES: usize = 150_000;

#[derive(Deserialize)]
pub struct DrawQuery {
    company: String,
    /// The company's website, when known, to look the logo up by.
    #[serde(default)]
    domain: String,
}

/// The last resort, when no logo can be found: the AI agent looks up what the company's logo looks like on the web and
/// draws it as SVG, in two or three versions to choose from. Only when the person asks, since it costs a request.
pub async fn drawn_logos(State(state): State<AppState>, Query(query): Query<DrawQuery>) -> ApiResult {
    let company = query.company.trim();
    if company.is_empty() || company.chars().count() > 200 {
        return Err(ApiError::BadRequest("Give the company's name."));
    }
    let domain = company_domain(&query.domain).or_else(|| directory().domain_for(company));
    let question = match &domain {
        Some(domain) => format!("Company: {company}\nWebsite: {domain}"),
        None => format!("Company: {company}"),
    };
    let answer = ask_model(&state, DRAW_INSTRUCTIONS, &question, 3, 16000).await?;
    let logos: Vec<Value> = drawings_in_answer(&answer)
        .into_iter()
        .map(|(label, svg)| json!({ "label": label, "svg": svg }))
        .collect();
    Ok(no_store(json!({ "logos": logos, "domain": domain.unwrap_or_default() })))
}

/// The drawings in the model's answer that are safe to show: SVG documents with nothing in them that could run code,
/// load another file or reach the network.
fn drawings_in_answer(answer: &str) -> Vec<(String, String)> {
    let (Some(start), Some(end)) = (answer.find('{'), answer.rfind('}')) else { return Vec::new() };
    let Ok(parsed) = serde_json::from_str::<Value>(&answer[start..=end]) else { return Vec::new() };
    parsed["logos"].as_array().into_iter().flatten().filter_map(|logo| {
        let svg = logo["svg"].as_str()?.trim();
        let label = logo["label"].as_str().unwrap_or("Logo").chars().take(40).collect::<String>();
        is_safe_svg(svg).then(|| (label, svg.to_string()))
    }).take(4).collect()
}

fn is_safe_svg(svg: &str) -> bool {
    if svg.len() > MAX_SVG_BYTES || !svg.starts_with("<svg") || !svg.ends_with("</svg>") {
        return false;
    }
    let lower = svg.to_ascii_lowercase();
    let refused = ["<script", "javascript:", "<foreignobject", "<image", "<iframe", "<!entity", "<!doctype", "<?xml-stylesheet",
        "@import", "url(http", "url(//", "url(data", "<use", "<a ", "<a>", "<feimage", "<animate", "<set", "<handler", "<style"];
    if refused.iter().any(|tag| lower.contains(tag)) {
        return false;
    }
    // Links only within the drawing, such as to a gradient, and no event handlers.
    let bytes = lower.as_bytes();
    for (index, _) in lower.match_indices("href") {
        let rest = lower[index + 4..].trim_start_matches([' ', '=', '"', '\'']);
        if !rest.starts_with('#') {
            return false;
        }
    }
    let mut index = 0;
    while let Some(found) = lower[index..].find("on") {
        let at = index + found;
        let before = if at == 0 { b' ' } else { bytes[at - 1] };
        let name_end = lower[at + 2..].find(|c: char| !c.is_ascii_alphabetic()).map_or(lower.len(), |end| at + 2 + end);
        let after = lower[name_end..].trim_start();
        if (before.is_ascii_whitespace() || before == b'/' || before == b'"' || before == b'\'') && name_end > at + 2 && after.starts_with('=') {
            return false;
        }
        index = at + 2;
    }
    true
}

#[derive(Deserialize)]
pub struct NewerLogoQuery {
    domain: String,
    #[serde(default)]
    company: String,
}

/// Find newer logo: the company's current logo, looked up now rather than taken from the built-in directory. Wikidata
/// is asked first; when it has no logo for the company, the AI agent is asked for the logo image on the company's own
/// website. What is found replaces the directory's logo for this company from then on.
pub async fn newer_logo(State(state): State<AppState>, Query(query): Query<NewerLogoQuery>) -> ApiResult {
    let domain = company_domain(&query.domain).ok_or(ApiError::BadRequest("Invalid company domain."))?;
    let company = query.company.trim();
    let from_wikidata = match wikidata_logo(&domain, company).await {
        Ok(found) => found,
        Err(reason) => {
            eprintln!("Could not ask Wikidata for the logo of {domain}: {reason}");
            None
        }
    };
    let mut found = None;
    if let Some(file) = from_wikidata {
        if let Ok(Some(logo)) = commons_logo(&file).await {
            save_updated_logo(&state, &domain, &file);
            found = Some(logo);
        }
    }
    if found.is_none() {
        let name = if company.is_empty() { domain.as_str() } else { company };
        let question = format!("Find the current official logo of the company {name:?}, whose website is {domain}.");
        let answer = ask_model(&state, LOGO_INSTRUCTIONS, &question, 3, 4000).await?;
        if let Some(address) = logo_address_in_answer(&answer, &domain) {
            if let Ok(Some(logo)) = image_at(&address).await {
                save_updated_logo(&state, &domain, &address);
                found = Some(logo);
            }
        }
    }
    let Some((bytes, content_type, page)) = found else {
        return Err(ApiError::Failed(StatusCode::NOT_FOUND, "No newer logo found."));
    };
    let headers = [
        (header::CONTENT_TYPE, content_type.to_string()),
        (header::CACHE_CONTROL, "no-store".to_string()),
        (PHOTO_SOURCE, "logo".to_string()),
        (PHOTO_PAGE, page),
        (PHOTO_FOR, domain),
    ];
    Ok((headers, bytes).into_response())
}

const LOGO_INSTRUCTIONS: &str = "You find a company's current official logo. Reply with only the full https address of \
the logo as a PNG, JPEG or WebP image file, on the company's own website or on upload.wikimedia.org, and nothing else. \
Prefer a large, square or nearly square version. If you cannot find one, reply NONE.";

/// The logo image address in the model's answer: https, on the company's own domain or Wikimedia's.
fn logo_address_in_answer(answer: &str, domain: &str) -> Option<String> {
    answer.split(|c: char| c.is_whitespace() || matches!(c, '<' | '>' | '"' | '\'' | '(' | ')' | '`' | '*')).find_map(|word| {
        let url = url::Url::parse(word.trim_end_matches(['.', ','])).ok()?;
        let host = url.host_str()?.to_ascii_lowercase();
        let own = host == domain || host.ends_with(&format!(".{domain}")) || host == "upload.wikimedia.org";
        (url.scheme() == "https" && own && is_public_name(&host) && url.username().is_empty()).then(|| url.to_string())
    })
}

/// The company's current logo file on Commons, from Wikidata: the company found by name whose website is `domain`.
async fn wikidata_logo(domain: &str, company: &str) -> Result<Option<String>, String> {
    let mut names = vec![company.to_string()];
    names.push(domain.split('.').next().unwrap_or(domain).to_string());
    for name in names.into_iter().filter(|name| !name.is_empty()) {
        let search = url::Url::parse_with_params("https://www.wikidata.org/w/api.php", &[
            ("action", "wbsearchentities"), ("search", name.as_str()), ("language", "en"), ("type", "item"), ("limit", "7"), ("format", "json"),
        ]).map_err(|error| error.to_string())?;
        let results = wikidata_json(&search).await?;
        let ids: Vec<&str> = results["search"].as_array().into_iter().flatten().filter_map(|item| item["id"].as_str()).collect();
        if ids.is_empty() {
            continue;
        }
        let entities = url::Url::parse_with_params("https://www.wikidata.org/w/api.php", &[
            ("action", "wbgetentities"), ("ids", ids.join("|").as_str()), ("props", "claims"), ("format", "json"),
        ]).map_err(|error| error.to_string())?;
        let entities = wikidata_json(&entities).await?;
        for id in ids {
            let claims = &entities["entities"][id]["claims"];
            let sites = claim_values(&claims["P856"]);
            if sites.iter().filter_map(|site| company_domain(site)).any(|site| site == domain) {
                return Ok(current_claim(&claims["P154"]));
            }
        }
    }
    Ok(None)
}

/// JSON from Wikidata or Wikipedia, asked once more after a pause if refused, as they do to bursts of requests.
pub(crate) async fn wikidata_json(url: &url::Url) -> Result<serde_json::Value, String> {
    for attempt in 0..2 {
        if attempt > 0 {
            tokio::time::sleep(Duration::from_millis(1500)).await;
        }
        if let Some((bytes, _)) = fetch(url, Limit::Refuse(MAX_PAGE_BYTES * 4)).await? {
            return serde_json::from_slice(&bytes).map_err(|error| error.to_string());
        }
    }
    Err("Wikidata did not answer".into())
}

fn claim_values(claims: &serde_json::Value) -> Vec<String> {
    claims.as_array().into_iter().flatten().filter_map(|claim| claim["mainsnak"]["datavalue"]["value"].as_str().map(str::to_string)).collect()
}

/// The current value of a claim: the preferred one, else a normal one, never a deprecated or retired one.
pub(crate) fn current_claim(claims: &serde_json::Value) -> Option<String> {
    let current: Vec<&serde_json::Value> = claims.as_array().into_iter().flatten()
        .filter(|claim| claim["rank"] != "deprecated" && claim["qualifiers"]["P582"].is_null())
        .collect();
    let chosen = current.iter().find(|claim| claim["rank"] == "preferred").or(current.first())?;
    chosen["mainsnak"]["datavalue"]["value"].as_str().map(str::to_string)
}

/// The company websites the AI agent named, by company name, so asking again costs nothing.
type DomainCache = HashMap<String, (Instant, Option<String>)>;
static AI_DOMAINS: LazyLock<Mutex<DomainCache>> = LazyLock::new(Default::default);
const AI_DOMAIN_FOR: Duration = Duration::from_secs(24 * 60 * 60);

const WEBSITE_INSTRUCTIONS: &str = "You find the official website of a company. Reply with only its domain name, such \
as acme.com, and nothing else. If you cannot tell which company is meant, or it has no website, reply NONE. Never \
guess a domain from the name alone: only give one you know or have found to belong to that company.";

/// The domain the AI agent gives for a company's official website, checked to be a public company domain.
async fn ai_company_domain(state: &AppState, company: &str) -> Result<Option<String>, ApiError> {
    let key = company.to_lowercase();
    if let Some((_, domain)) = AI_DOMAINS.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).get(&key).filter(|(since, _)| since.elapsed() < AI_DOMAIN_FOR) {
        return Ok(domain.clone());
    }
    let question = format!("What is the official website of the company named {company:?}?");
    let answer = ask_model(state, WEBSITE_INSTRUCTIONS, &question, 2, 4000).await?;
    let domain = domain_in_answer(&answer);
    // An empty answer, such as a search cut short, is not remembered, so a later try can still find it.
    if domain.is_some() || !answer.trim().is_empty() {
        AI_DOMAINS.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).insert(key, (Instant::now(), domain.clone()));
    }
    Ok(domain)
}

/// The AI agent's answer to a question, in at most `max_tokens`. Claude may search the web up to `searches` times;
/// ChatGPT answers from what it knows.
async fn ask_model(state: &AppState, instructions: &str, question: &str, searches: u32, max_tokens: u32) -> Result<String, ApiError> {
    ask(state, &Ask { instructions, question, pictures: &[], searches, fetches: 0, max_tokens }).await
}

/// An image shown to the AI agent with a question.
pub(crate) struct Picture {
    pub bytes: Vec<u8>,
    pub media_type: &'static str,
}

/// A question for the AI agent.
pub(crate) struct Ask<'a> {
    pub instructions: &'a str,
    pub question: &'a str,
    /// Images to look at, numbered from 1 in the order given.
    pub pictures: &'a [Picture],
    /// How many web searches Claude may make.
    pub searches: u32,
    /// How many web pages Claude may open, among those its searches found (Claude 4.6 and later).
    pub fetches: u32,
    pub max_tokens: u32,
}

/// Whether the configured model can search the web: only Claude can here.
pub(crate) async fn model_searches_web(state: &AppState) -> bool {
    matches!(state.llm.connection(None).await, Ok(connection) if matches!(connection.provider, Provider::Anthropic))
}

/// The AI agent's answer: the last text it wrote.
pub(crate) async fn ask(state: &AppState, ask: &Ask<'_>) -> Result<String, ApiError> {
    use base64::Engine as _;
    let connection = state.llm.connection(None).await?;
    let model = connection.model.clone().ok_or(ApiError::Failed(StatusCode::CONFLICT, "Choose a model in Settings → AI agent first."))?;
    let http = state.llm.http();
    let encoded = |picture: &Picture| base64::engine::general_purpose::STANDARD.encode(&picture.bytes);
    // A long answer, such as drawings, or a long search takes longer.
    let wait = Duration::from_secs(90 + u64::from(ask.max_tokens) / 50 + u64::from(ask.searches + ask.fetches) * 10);
    Ok(match connection.provider {
        Provider::Anthropic => {
            let mut content = Vec::new();
            for (index, picture) in ask.pictures.iter().enumerate() {
                content.push(json!({ "type": "text", "text": format!("Image {}:", index + 1) }));
                content.push(json!({ "type": "image", "source": { "type": "base64", "media_type": picture.media_type, "data": encoded(picture) } }));
            }
            content.push(json!({ "type": "text", "text": ask.question }));
            let mut tools = Vec::new();
            if ask.searches > 0 {
                tools.push(json!({ "type": web_search_tool(&model), "name": "web_search", "max_uses": ask.searches }));
            }
            if let (true, Some(fetch)) = (ask.fetches > 0, web_fetch_tool(&model)) {
                tools.push(json!({ "type": fetch, "name": "web_fetch", "max_uses": ask.fetches }));
            }
            let mut body = json!({
                "model": model,
                "max_tokens": ask.max_tokens,
                "system": ask.instructions,
                "messages": [{ "role": "user", "content": content }],
            });
            if !tools.is_empty() {
                body["tools"] = Value::Array(tools);
            }
            if is_claude_5(&model) {
                body["output_config"] = json!({ "effort": "low" });
            }
            let mut response = Value::Null;
            // A long run of searches may pause; it is continued by sending its work back, a few times at most.
            for _ in 0..4 {
                let request = anthropic_request(http, reqwest::Method::POST, "/messages", &connection.api_key).timeout(wait);
                let request = with_fallbacks(request, &mut body, &model);
                response = send(request.json(&body), Provider::Anthropic).await?;
                if response["stop_reason"] != "pause_turn" {
                    break;
                }
                if let Some(messages) = body["messages"].as_array_mut() {
                    messages.push(json!({ "role": "assistant", "content": response["content"].clone() }));
                }
            }
            // The answer is the last text; earlier text may come before a search.
            response["content"].as_array().into_iter().flatten().filter(|block| block["type"] == "text")
                .filter_map(|block| block["text"].as_str()).next_back().unwrap_or_default().to_string()
        }
        Provider::Openai => {
            let mut content = Vec::new();
            for (index, picture) in ask.pictures.iter().enumerate() {
                content.push(json!({ "type": "text", "text": format!("Image {}:", index + 1) }));
                content.push(json!({ "type": "image_url", "image_url": { "url": format!("data:{};base64,{}", picture.media_type, encoded(picture)) } }));
            }
            content.push(json!({ "type": "text", "text": ask.question }));
            let body = json!({
                "model": model,
                "messages": [{ "role": "system", "content": ask.instructions }, { "role": "user", "content": content }],
            });
            let request = http.post(format!("{OPENAI_API}/chat/completions")).bearer_auth(&connection.api_key).timeout(wait);
            let response = send(request.json(&body), Provider::Openai).await?;
            response["choices"][0]["message"]["content"].as_str().unwrap_or_default().to_string()
        }
    })
}

fn is_claude_5(model: &str) -> bool {
    ["claude-opus-5", "claude-sonnet-5", "claude-haiku-5", "claude-fable-5", "claude-mythos-5"].iter().any(|family| model.starts_with(family))
}

/// The web search tool version the model takes: the newer one from the Claude 4.6 models on.
fn web_search_tool(model: &str) -> &'static str {
    if is_newer_claude(model) { "web_search_20260318" } else { "web_search_20250305" }
}

/// The web fetch tool for the model, from the Claude 4.6 models on; older models search without opening pages.
fn web_fetch_tool(model: &str) -> Option<&'static str> {
    is_newer_claude(model).then_some("web_fetch_20260318")
}

fn is_newer_claude(model: &str) -> bool {
    is_claude_5(model) || ["claude-opus-4-6", "claude-opus-4-7", "claude-opus-4-8", "claude-sonnet-4-6"].iter().any(|family| model.starts_with(family))
}

/// The company domain in the model's answer, if it gave one: the first word that is one.
fn domain_in_answer(answer: &str) -> Option<String> {
    if answer.trim().eq_ignore_ascii_case("none") {
        return None;
    }
    answer
        .split(|c: char| c.is_whitespace() || matches!(c, ',' | ';' | '(' | ')' | '<' | '>' | '"' | '\'' | '`' | '*'))
        .map(|word| word.trim_end_matches(['.', ':', '!']))
        .find(|word| word.contains('.'))
        .and_then(company_domain)
}

/// The company's domain from a web address, an email address, or a bare domain; `None` for anything that is not a
/// company's own public domain.
fn company_domain(candidate: &str) -> Option<String> {
    let candidate = candidate.trim().to_lowercase();
    let host = if let Some((_, domain)) = candidate.rsplit_once('@') {
        domain.to_string()
    } else {
        let with_scheme = if candidate.contains("://") { candidate.clone() } else { format!("https://{candidate}") };
        url::Url::parse(&with_scheme).ok()?.host_str()?.to_string()
    };
    let host = host.trim_end_matches('.').trim_start_matches("www.").to_string();
    let reserved = ["example.com", "example.net", "example.org"].contains(&host.as_str());
    (is_public_name(&host) && !reserved && !FREE_EMAIL_DOMAINS.contains(&host.as_str())).then_some(host)
}

/// Whether a found logo's page may be opened: the same check its site passed.
pub(crate) fn is_public_site(host: &str) -> bool {
    is_public_name(host)
}

/// A host name that can only be a public site: not an IP address, not a local or reserved name.
pub(crate) fn is_public_name(host: &str) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    let local = [".local", ".localhost", ".internal", ".lan", ".home", ".corp", ".test", ".invalid", ".example", ".arpa"]
        .iter()
        .any(|suffix| host.ends_with(suffix));
    host.contains('.')
        && host.len() <= 253
        && host.parse::<IpAddr>().is_err()
        && !host.starts_with('[')
        && host.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.')
        && !local
}

fn is_public_address(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(v4) => !(v4.is_private() || v4.is_loopback() || v4.is_link_local() || v4.is_unspecified()
            || v4.is_broadcast() || v4.is_documentation() || v4.octets()[0] == 100 && (64..128).contains(&v4.octets()[1])),
        IpAddr::V6(v6) => !(v6.is_loopback() || v6.is_unspecified() || (v6.segments()[0] & 0xfe00) == 0xfc00
            || (v6.segments()[0] & 0xffc0) == 0xfe80
            || v6.to_ipv4_mapped().is_some_and(|v4| !is_public_address(IpAddr::V4(v4)))),
    }
}

/// Refuses a host that resolves to a private address, such as a public name pointed at the local network.
async fn check_resolves_publicly(host: &str) -> Result<(), String> {
    let addresses: Vec<_> = tokio::net::lookup_host((host, 443)).await.map_err(|error| error.to_string())?.collect();
    if addresses.is_empty() || addresses.iter().any(|address| !is_public_address(address.ip())) {
        return Err("it resolves to a private address".into());
    }
    Ok(())
}

/// How a download ends: too big is no answer for an icon, but for a page what came so far is enough.
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Limit {
    Refuse(usize),
    /// Stops after this many bytes, or once the page's `</head>` has arrived: icon links are in the head.
    PageHead(usize),
}

pub(crate) async fn fetch(url: &url::Url, limit: Limit) -> Result<Option<(Vec<u8>, url::Url)>, String> {
    let host = url.host_str().filter(|host| is_public_name(host)).ok_or("not a public host")?;
    check_resolves_publicly(host).await?;
    let mut response = HTTP.get(url.clone()).send().await.map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Ok(None);
    }
    let final_url = response.url().clone();
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| error.to_string())? {
        bytes.extend_from_slice(&chunk);
        match limit {
            Limit::Refuse(most) if bytes.len() > most => return Ok(None),
            Limit::PageHead(most) if bytes.len() > most || contains_head_end(&bytes) => break,
            _ => {}
        }
    }
    Ok(Some((bytes, final_url)))
}

/// The best icon on the company's website, and whether it is small: under the size wanted, but kept as a last resort.
async fn site_logo(domain: &str) -> Result<Option<(FoundLogo, bool)>, String> {
    let home = url::Url::parse(&format!("https://{domain}/")).map_err(|error| error.to_string())?;
    let (page, base) = match fetch(&home, Limit::PageHead(MAX_PAGE_BYTES)).await {
        Ok(Some((bytes, final_url))) => (String::from_utf8_lossy(&bytes).into_owned(), final_url),
        Ok(None) | Err(_) => (String::new(), home.clone()),
    };
    let mut candidates = icon_links(&page, &base);
    // Sites often have one at the conventional address without linking it.
    if let Ok(conventional) = base.join("/apple-touch-icon.png") {
        if !candidates.contains(&conventional) {
            candidates.push(conventional);
        }
    }
    let mut small: Option<(u32, FoundLogo)> = None;
    for candidate in candidates.into_iter().take(MAX_CANDIDATES) {
        if let Ok(Some((bytes, _))) = fetch(&candidate, Limit::Refuse(MAX_ICON_BYTES)).await {
            let Some((content_type, _)) = image_type(&bytes) else { continue };
            let found = (bytes, content_type, base.origin().ascii_serialization());
            match png_side(&found.0) {
                Some(side) if side < MIN_ICON_PIXELS => {
                    if side >= MIN_SMALL_ICON_PIXELS && small.as_ref().is_none_or(|(best, _)| side > *best) {
                        small = Some((side, found));
                    }
                }
                _ => return Ok(Some((found, false))),
            }
        }
    }
    Ok(small.map(|(_, found)| (found, true)))
}

fn contains_head_end(bytes: &[u8]) -> bool {
    bytes.windows(7).any(|window| window.eq_ignore_ascii_case(b"</head>"))
}

/// The icon size wanted: a 32-pixel favicon is a blur in an avatar. Sizes are read from PNG headers; other formats
/// are taken as they are.
const MIN_ICON_PIXELS: u32 = 64;

/// The smallest site icon kept as a last resort, when neither a larger one nor a known logo is found (Southwest's
/// largest is 57 pixels).
const MIN_SMALL_ICON_PIXELS: u32 = 32;

/// A PNG's shorter side, from its header.
fn png_side(bytes: &[u8]) -> Option<u32> {
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") || bytes.len() < 24 {
        return None;
    }
    let dimension = |at: usize| u32::from_be_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]);
    Some(dimension(16).min(dimension(20)))
}

fn too_small(bytes: &[u8]) -> bool {
    png_side(bytes).is_some_and(|side| side < MIN_ICON_PIXELS)
}

/// The icons a page links to, best first: apple-touch-icons, then other icons by their stated size. SVG and ICO are
/// left out, since they cannot be saved as a contact image.
fn icon_links(page: &str, base: &url::Url) -> Vec<url::Url> {
    let lower = page.to_ascii_lowercase();
    let mut found: Vec<(u32, url::Url)> = Vec::new();
    let mut rest = 0;
    while let Some(start) = lower[rest..].find("<link") {
        let start = rest + start;
        let Some(end) = lower[start..].find('>') else { break };
        let tag = &page[start..start + end];
        rest = start + end;
        let attribute = |name: &str| attribute_value(tag, name);
        let rel = attribute("rel").unwrap_or_default().to_ascii_lowercase();
        let Some(href) = attribute("href") else { continue };
        let kind = attribute("type").unwrap_or_default().to_ascii_lowercase();
        let path = href.split(['?', '#']).next().unwrap_or_default().to_ascii_lowercase();
        if !rel.split_whitespace().any(|word| word == "icon" || word.starts_with("apple-touch-icon"))
            || kind.contains("svg") || kind.contains("icon") && !kind.contains("png") || path.ends_with(".svg") || path.ends_with(".ico")
        {
            continue;
        }
        let size = attribute("sizes")
            .and_then(|sizes| sizes.split_whitespace().filter_map(|size| size.split(['x', 'X']).next()?.parse::<u32>().ok()).max())
            .unwrap_or(0);
        // Apple touch icons are made to be shown as a tile, at 180 pixels unless stated.
        let rank = if rel.contains("apple-touch-icon") { 10_000 + size.max(180) } else { size };
        if let Ok(url) = base.join(&href) {
            if url.scheme() == "https" && !found.iter().any(|(_, existing)| existing == &url) {
                found.push((rank, url));
            }
        }
    }
    found.sort_by_key(|(rank, _)| std::cmp::Reverse(*rank));
    found.into_iter().map(|(_, url)| url).collect()
}

/// An attribute's value in a tag, quoted or not.
fn attribute_value(tag: &str, name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let mut from = 0;
    while let Some(position) = lower[from..].find(name) {
        let start = from + position;
        from = start + name.len();
        let before_ok = start > 0 && lower.as_bytes()[start - 1].is_ascii_whitespace();
        let after = lower[from..].trim_start();
        if !before_ok || !after.starts_with('=') {
            continue;
        }
        let value_start = tag.len() - after.len() + 1;
        let value = tag[value_start..].trim_start();
        return Some(match value.chars().next()? {
            quote @ ('"' | '\'') => value[1..].split(quote).next()?.to_string(),
            _ => {
                let token = value.split_whitespace().next()?;
                // `href=/a.png/>` ends the tag; the slash is not part of the value.
                let ends_tag = value.trim_end() == token;
                (if ends_tag && token.len() > 1 { token.strip_suffix('/').unwrap_or(token) } else { token }).to_string()
            }
        });
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_company_domains_only() {
        assert_eq!(company_domain("ada@analytical-engines.co.uk").as_deref(), Some("analytical-engines.co.uk"));
        assert_eq!(company_domain("https://www.Acme.com/about").as_deref(), Some("acme.com"));
        assert_eq!(company_domain("acme.com").as_deref(), Some("acme.com"));
        for not_a_company in ["ada@gmail.com", "bob@outlook.com", "http://localhost:3000", "10.0.0.1", "printer.local",
            "https://192.168.1.10/", "nobody@example.com", "x@[127.0.0.1]", "intranet"] {
            assert_eq!(company_domain(not_a_company), None, "{not_a_company}");
        }
    }

    #[test]
    fn takes_logo_addresses_only_from_the_company_or_wikimedia() {
        assert_eq!(logo_address_in_answer("https://www.att.com/logo.png", "att.com").as_deref(), Some("https://www.att.com/logo.png"));
        assert!(logo_address_in_answer("Here: https://upload.wikimedia.org/a/b/Logo.png.", "att.com").is_some());
        assert_eq!(logo_address_in_answer("https://evil.example/logo.png", "att.com"), None);
        assert_eq!(logo_address_in_answer("http://www.att.com/logo.png", "att.com"), None);
        assert_eq!(logo_address_in_answer("NONE", "att.com"), None);
    }

    #[test]
    fn picks_the_current_claim() {
        let claims = serde_json::json!([
            { "rank": "normal", "mainsnak": { "datavalue": { "value": "Old.svg" } }, "qualifiers": { "P582": [{}] } },
            { "rank": "normal", "mainsnak": { "datavalue": { "value": "Normal.svg" } } },
            { "rank": "preferred", "mainsnak": { "datavalue": { "value": "New.svg" } } },
        ]);
        assert_eq!(current_claim(&claims).as_deref(), Some("New.svg"));
    }

    #[test]
    fn normalizes_company_names() {
        assert_eq!(normalized_company("AT&T Inc."), "at&t");
        assert_eq!(normalized_company("The Toro Company"), "toro");
        assert_eq!(normalized_company("Johnson & Johnson"), "johnson & johnson");
        assert_eq!(normalized_company("Nestlé S.A."), "nestlé");
        assert_eq!(normalized_company("Company"), "company");
    }

    #[test]
    fn finds_companies_in_the_directory_and_skips_shared_names() {
        let directory = Directory::parse("# header\natt.com\tAT&T logo.svg\tAT&T\tAT&T Inc.\nacme.com\t\tAcme\nacme.de\t\tAcme GmbH\n");
        assert_eq!(directory.domain_for("AT&T, Inc.").as_deref(), Some("att.com"));
        assert_eq!(directory.logo_for("att.com"), Some("AT&T logo.svg"));
        assert_eq!(directory.domain_for("Acme"), None);
        assert_eq!(directory.logo_for("acme.com"), None);
    }

    #[test]
    fn the_built_in_directory_knows_large_companies() {
        assert_eq!(directory().domain_for("AT&T").as_deref(), Some("att.com"));
        assert!(directory().logo_for("att.com").is_some());
        assert!(directory().domains.len() > 5_000);
    }

    #[test]
    fn reads_the_domain_from_the_models_answer() {
        assert_eq!(domain_in_answer("acme.com").as_deref(), Some("acme.com"));
        assert_eq!(domain_in_answer("The official site is https://www.acme.co.uk/.").as_deref(), Some("acme.co.uk"));
        assert_eq!(domain_in_answer("**acme.io**").as_deref(), Some("acme.io"));
        assert_eq!(domain_in_answer("NONE"), None);
        assert_eq!(domain_in_answer("I am not sure."), None);
        assert_eq!(domain_in_answer("localhost.local"), None);
    }

    #[test]
    fn chooses_the_web_search_tool_for_the_model() {
        assert_eq!(web_search_tool("claude-opus-5-5"), "web_search_20260318");
        assert_eq!(web_search_tool("claude-sonnet-4-6"), "web_search_20260318");
        assert_eq!(web_search_tool("claude-haiku-4-5"), "web_search_20250305");
        assert_eq!(web_fetch_tool("claude-opus-5-5"), Some("web_fetch_20260318"));
        assert_eq!(web_fetch_tool("claude-haiku-4-5"), None);
    }

    #[test]
    fn treats_private_addresses_as_private() {
        for private in ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.0.10", "169.254.1.1", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:192.168.0.1"] {
            assert!(!is_public_address(private.parse().unwrap()), "{private}");
        }
        assert!(is_public_address("93.184.215.14".parse().unwrap()));
        assert!(is_public_address("2606:2800:21f:cb07:6820:80da:af6b:8b2c".parse().unwrap()));
    }

    #[test]
    fn ranks_the_icons_a_page_links() {
        let base = url::Url::parse("https://acme.com/en/").unwrap();
        let page = r#"<html><head>
            <link rel="icon" href="/favicon.ico">
            <LINK REL="icon" type="image/png" sizes="32x32" href="/icon-32.png">
            <link rel='icon' sizes="192x192" href='icons/icon-192.png'>
            <link rel="icon" type="image/svg+xml" href="/logo.svg">
            <link rel="apple-touch-icon" href="https://cdn.acme.com/touch.png" />
            <link rel="stylesheet" href="/site.css">
            <link rel="icon" href="http://acme.com/insecure.png">
        </head></html>"#;
        let links: Vec<String> = icon_links(page, &base).into_iter().map(String::from).collect();
        assert_eq!(links, ["https://cdn.acme.com/touch.png", "https://acme.com/en/icons/icon-192.png", "https://acme.com/icon-32.png"]);
    }

    #[test]
    fn skips_icons_too_small_for_an_avatar() {
        let png = |side: u32| [b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".as_slice(), &side.to_be_bytes(), &side.to_be_bytes()].concat();
        assert!(too_small(&png(32)));
        assert!(!too_small(&png(180)));
        assert!(!too_small(b"\xff\xd8\xff not a png"));
    }

    #[test]
    fn reads_attributes_quoted_or_not() {
        assert_eq!(attribute_value(r#"<link rel=icon href=/a.png"#, "href").as_deref(), Some("/a.png"));
        assert_eq!(attribute_value(r#"<link rel=icon href=/a.png/"#, "href").as_deref(), Some("/a.png"));
        assert_eq!(attribute_value(r#"<link href=/c.png rel=icon"#, "href").as_deref(), Some("/c.png"));
        assert_eq!(attribute_value(r#"<link data-href="x" href='/b.png'"#, "href").as_deref(), Some("/b.png"));
        assert_eq!(attribute_value(r#"<link rel="apple-touch-icon""#, "href"), None);
    }
    #[test]
    fn keeps_only_safe_drawings() {
        let good = r##"<svg viewBox="0 0 10 10"><defs><linearGradient id="g"/></defs><path fill="url(#g)" d="M0 0h10v10z"/><text>Acme</text></svg>"##;
        assert!(is_safe_svg(good));
        for bad in [
            r#"<svg viewBox="0 0 1 1"><script>alert(1)</script></svg>"#,
            r#"<svg viewBox="0 0 1 1" onload="alert(1)"></svg>"#,
            r#"<svg viewBox="0 0 1 1"><rect onclick = "x()"/></svg>"#,
            r#"<svg viewBox="0 0 1 1"><image href="https://example.com/a.png"/></svg>"#,
            r#"<svg viewBox="0 0 1 1"><a href="https://example.com">x</a></svg>"#,
            r#"<svg viewBox="0 0 1 1"><rect fill="url(https://example.com/x)"/></svg>"#,
            r#"<svg viewBox="0 0 1 1"><style>@import "x.css";</style></svg>"#,
            "<div></div>",
        ] {
            assert!(!is_safe_svg(bad), "{bad}");
        }
        // Words that merely contain "on", like "content" or a font name, are fine.
        assert!(is_safe_svg(r#"<svg viewBox="0 0 1 1"><text font-family="Montserrat">Lion</text></svg>"#));
        let answer = format!("Here you go: {{\"logos\": [{{\"label\": \"Icon\", \"svg\": {}}}, {{\"label\": \"Bad\", \"svg\": \"<svg onload=\\\"x\\\"></svg>\"}}]}}", serde_json::to_string(good).unwrap());
        let found = drawings_in_answer(&answer);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].0, "Icon");
    }

}
