//! Find Image's search of the open web, done by the AI agent the way a careful person would do it: search for the
//! person or company, open the likely pages, gather candidate images, and then look at the candidates and pick the
//! one that really is this person, or this company's current logo, or none. Only with a Claude model, which can
//! search the web; only when the person asks, since each search is billed to their AI account.

use axum::extract::{Query, State};
use axum::http::StatusCode;
use base64::Engine as _;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::card_scans::image_type;
use crate::company_logos::{ask, fetch, is_public_name, model_searches_web, Ask, Limit, Picture, MAX_ICON_BYTES};
use crate::server::{no_store, ApiError, ApiResult, AppState};

/// Sites whose terms forbid taking their images this way, or whose images are other people's uploads.
const REFUSED_SITES: [&str; 12] = [
    "linkedin.com", "licdn.com", "facebook.com", "fbcdn.net", "instagram.com", "cdninstagram.com", "twitter.com", "x.com",
    "twimg.com", "tiktok.com", "pinterest.com", "pinimg.com",
];

/// The most candidate images looked at.
const MAX_CANDIDATES: usize = 4;

const FIND_PERSON: &str = "You find a photo of one specific person's face for their contact card, searching the web as a \
determined person would; a photo of them matters far more than anything else on the card. Search for their name with \
their company, then with their job title, and try other queries if those find nothing (past employers, their field, \
\"speaker\", \"profile\", \"headshot\"). Open the pages most likely to show them (their employer's site and blog, \
conference speaker pages, news articles and interviews, university and research pages, patent or paper author pages, \
Wikipedia), and collect the addresses of photos that are clearly of this person: a portrait or headshot on a page that \
names them and matches their company or role. Give the direct address of each image file (PNG, JPEG or WebP), not of a page. Never use images from LinkedIn, \
Facebook, Instagram, X, TikTok or Pinterest. Work quickly, since someone is waiting: make your searches together in one turn, then open the two or three most \
likely pages together, and stop as soon as you have two good images. Reply with only JSON: {\"candidates\": [{\"image\": \"https://...\", \
\"page\": \"https://...\"}]}, best first, at most 4. If you find none, reply {\"candidates\": []}.";

const FIND_LOGO: &str = "You find a company's current official logo for a contact card, searching the web as a careful \
person would. Search for the company's logo and brand pages, open the likely pages (the company's own website, its press \
or brand page, Wikipedia or Wikimedia Commons), and collect the addresses of the current logo as an image file (PNG, \
JPEG or WebP, not SVG). Prefer the icon or symbol on its own when the company has one, and a large version. Give the \
direct address of each image file, not of a page. Never use images from LinkedIn, Facebook, Instagram, X, TikTok or \
Pinterest. Work quickly, since someone is waiting: make your searches together in one turn, then open the two or three most \
likely pages together, and stop as soon as you have two good images. Reply with only JSON: {\"candidates\": [{\"image\": \"https://...\", \"page\": \"https://...\"}]}, best \
first, at most 4. If you find none, reply {\"candidates\": []}.";

const JUDGE_PERSON: &str = "You check photos found on the web for a contact card. Keep only the images that are clearly \
photos of this specific person: portraits in which they are the main subject, from a page that identifies them, \
matching what is known about them. Leave out group photos where they cannot be singled out, logos, illustrations, and \
anyone else. Rank the ones you keep, best first. Reply with only JSON: {\"keep\": [{\"image\": <image number>, \
\"reason\": \"<one short sentence>\"}]}, or {\"keep\": []} if none is right.";

const JUDGE_LOGO: &str = "You check logos found on the web for a contact card. Keep only the images that are clearly this \
company's current official logo or its icon, cleanly drawn: not an old version, a photo of a sign, or another company's \
logo. Rank the ones you keep, best first, putting the icon or symbol alone ahead of the full logo. Reply with only JSON: \
{\"keep\": [{\"image\": <image number>, \"reason\": \"<one short sentence>\"}]}, or {\"keep\": []} if none is right.";

#[derive(Deserialize)]
pub struct WebQuery {
    /// "person" for an image of the contact, "logo" for their company's logo.
    kind: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    company: String,
    #[serde(default)]
    title: String,
    /// The company's website, when known.
    #[serde(default)]
    domain: String,
}

struct Candidate {
    image: url::Url,
    page: String,
}

pub async fn web_photo(State(state): State<AppState>, Query(query): Query<WebQuery>) -> ApiResult {
    let person = match query.kind.as_str() {
        "person" => true,
        "logo" => false,
        _ => return Err(ApiError::BadRequest("Unknown kind of image.")),
    };
    let field = |value: &str| value.trim().chars().take(200).collect::<String>();
    let (name, company, title, domain) = (field(&query.name), field(&query.company), field(&query.title), field(&query.domain));
    if (person && name.split_whitespace().count() < 2) || (!person && company.is_empty()) {
        return Err(ApiError::BadRequest(if person { "Give the person's full name." } else { "Give the company's name." }));
    }
    if !model_searches_web(&state).await {
        return Err(ApiError::Failed(StatusCode::CONFLICT, "Searching the web needs a Claude model in Settings → AI agent."));
    }
    let mut known = Vec::new();
    if person {
        known.push(format!("Person: {name}"));
    }
    if !title.is_empty() && person {
        known.push(format!("Job title: {title}"));
    }
    if !company.is_empty() {
        known.push(format!("Company: {company}"));
    }
    if !domain.is_empty() {
        known.push(format!("Company website: https://{domain}/"));
    }
    let known = known.join("\n");

    let started = std::time::Instant::now();
    let answer = ask(&state, &Ask {
        instructions: if person { FIND_PERSON } else { FIND_LOGO },
        question: &known, pictures: &[], searches: 3, fetches: 3, max_tokens: 6000,
    }).await?;
    let searched = started.elapsed();
    // The images are downloaded all at once, and kept in the model's order.
    let downloads: Vec<_> = candidates_in_answer(&answer).into_iter().map(|candidate| tokio::spawn(async move {
        (fetch(&candidate.image, Limit::Refuse(MAX_ICON_BYTES)).await, candidate.page)
    })).collect();
    let mut pictures = Vec::new();
    let mut pages = Vec::new();
    for download in downloads {
        let Ok((Ok(Some((bytes, _))), page)) = download.await else { continue };
        let Some((media_type, _)) = image_type(&bytes) else { continue };
        if png_side(&bytes).is_some_and(|side| side < 64) {
            continue;
        }
        pictures.push(Picture { bytes, media_type });
        pages.push(page);
    }
    let downloaded = started.elapsed();
    let not_found = ApiError::Failed(StatusCode::NOT_FOUND, if person { "No image of this person was found on the web." } else { "No logo was found on the web." });
    if pictures.is_empty() {
        eprintln!("Web {} search: {:.1} s searching, no images to download", if person { "photo" } else { "logo" }, searched.as_secs_f32());
        return Err(not_found);
    }
    let sources = pages.iter().enumerate().map(|(index, page)| format!("Image {} is from {page}", index + 1)).collect::<Vec<_>>().join("\n");
    let verdict = ask(&state, &Ask {
        instructions: if person { JUDGE_PERSON } else { JUDGE_LOGO },
        question: &format!("{known}\n\n{sources}"), pictures: &pictures, searches: 0, fetches: 0, max_tokens: 2000,
    }).await?;
    let kept = verdict_in_answer(&verdict, pictures.len());
    eprintln!(
        "Web {} search: {:.1} s searching, {:.1} s downloading {} images, {:.1} s judging; {} kept",
        if person { "photo" } else { "logo" }, searched.as_secs_f32(), (downloaded - searched).as_secs_f32(), pictures.len(),
        (started.elapsed() - downloaded).as_secs_f32(), kept.len(),
    );
    if kept.is_empty() {
        return Err(not_found);
    }
    // Every image the model kept, best first, for the person to choose among.
    let photos: Vec<Value> = kept.into_iter().map(|(index, reason)| json!({
        "image": base64::engine::general_purpose::STANDARD.encode(&pictures[index].bytes),
        "type": pictures[index].media_type,
        "page": pages[index],
        "reason": reason,
    })).collect();
    Ok(no_store(json!({ "photos": photos, "for": if person { name } else { domain_or(&domain, &company) } })))
}

fn domain_or(domain: &str, company: &str) -> String {
    if domain.is_empty() { company.to_string() } else { domain.to_string() }
}

/// A PNG's shorter side, from its header.
fn png_side(bytes: &[u8]) -> Option<u32> {
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") || bytes.len() < 24 {
        return None;
    }
    let dimension = |at: usize| u32::from_be_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]);
    Some(dimension(16).min(dimension(20)))
}

fn json_in(answer: &str) -> Option<Value> {
    let (start, end) = (answer.find('{')?, answer.rfind('}')?);
    serde_json::from_str(answer.get(start..=end)?).ok()
}

fn refused(host: &str) -> bool {
    REFUSED_SITES.iter().any(|site| host == *site || host.ends_with(&format!(".{site}")))
}

/// An image's address, if it may be downloaded: https, on a public site, and not one of the refused sites.
pub(crate) fn allowed_image(address: &str) -> Option<url::Url> {
    let image = url::Url::parse(address.trim()).ok()?;
    let host = image.host_str()?.to_ascii_lowercase();
    if image.scheme() != "https" || !is_public_name(&host) || refused(&host) || !image.username().is_empty() {
        return None;
    }
    Some(image)
}

/// The page an image was found on, to show with it: https and not a refused site, else the image's own address.
pub(crate) fn image_page(page: Option<&str>, image: &url::Url) -> String {
    page.and_then(|page| url::Url::parse(page.trim()).ok())
        .filter(|page| page.scheme() == "https" && page.host_str().is_some_and(|host| !refused(&host.to_ascii_lowercase())))
        .map_or_else(|| image.to_string(), |page| page.to_string())
}

/// Downloads an image found on the web: none that is not a JPEG, PNG or WebP, too large, or a tiny PNG icon.
pub(crate) async fn download_image(image: &url::Url) -> Option<Picture> {
    let (bytes, _) = fetch(image, Limit::Refuse(MAX_ICON_BYTES)).await.ok()??;
    let (media_type, _) = image_type(&bytes)?;
    if png_side(&bytes).is_some_and(|side| side < 64) {
        return None;
    }
    Some(Picture { bytes, media_type })
}

/// The candidate images in the model's answer: https addresses on public sites, none from a refused site.
fn candidates_in_answer(answer: &str) -> Vec<Candidate> {
    let Some(parsed) = json_in(answer) else { return Vec::new() };
    parsed["candidates"].as_array().into_iter().flatten().filter_map(|candidate| {
        let image = allowed_image(candidate["image"].as_str()?)?;
        let page = image_page(candidate["page"].as_str(), &image);
        Some(Candidate { image, page })
    }).take(MAX_CANDIDATES).collect()
}

/// The images the model kept, best first, counted from 0, each with why; out-of-range and repeated numbers left out.
fn verdict_in_answer(answer: &str, count: usize) -> Vec<(usize, String)> {
    let Some(parsed) = json_in(answer) else { return Vec::new() };
    let mut kept: Vec<(usize, String)> = Vec::new();
    for entry in parsed["keep"].as_array().into_iter().flatten() {
        let Some(number) = entry["image"].as_u64().and_then(|number| usize::try_from(number).ok()) else { continue };
        if !(1..=count).contains(&number) || kept.iter().any(|(index, _)| *index == number - 1) {
            continue;
        }
        kept.push((number - 1, entry["reason"].as_str().unwrap_or_default().chars().take(200).collect()));
    }
    kept
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_candidates_only_from_allowed_public_sites() {
        let answer = r#"Found: {"candidates": [
            {"image": "https://media.licdn.com/a.jpg", "page": "https://www.linkedin.com/in/x"},
            {"image": "http://example.org/b.jpg", "page": "https://example.org/"},
            {"image": "https://localhost/c.jpg", "page": "https://example.org/"},
            {"image": "https://research.example.com/people/jane.jpg", "page": "https://research.example.com/people/jane"},
            {"image": "https://cdn.example.net/d.png", "page": "https://www.facebook.com/jane"}
        ]}"#;
        let found = candidates_in_answer(answer);
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].page, "https://research.example.com/people/jane");
        // A refused page is not shown; the image's own address stands in for it.
        assert_eq!(found[1].page, "https://cdn.example.net/d.png");
    }

    #[test]
    fn reads_the_verdict() {
        assert_eq!(
            verdict_in_answer(r#"{"keep": [{"image": 2, "reason": "Headshot on his profile page."}, {"image": 4}, {"image": 2}, {"image": 1}]}"#, 3),
            vec![(1, "Headshot on his profile page.".to_string()), (0, String::new())]
        );
        assert!(verdict_in_answer(r#"{"keep": []}"#, 3).is_empty());
        assert!(verdict_in_answer("no idea", 3).is_empty());
    }
}
