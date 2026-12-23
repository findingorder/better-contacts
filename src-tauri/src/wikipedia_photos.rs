//! Photos of notable people from Wikipedia: the portrait on a person's Wikidata entry, or else the lead image of their
//! English Wikipedia article. Looked up by name, and matched to the contact by company so a namesake is not taken.

use axum::extract::Query;
use axum::http::{header, StatusCode};
use axum::response::IntoResponse;
use serde::Deserialize;
use serde_json::Value;

use crate::card_scans::image_type;
use crate::company_logos::{
    current_claim, fetch, normalized_company, wikidata_json, Limit, MAX_ICON_BYTES, PHOTO_FOR, PHOTO_PAGE, PHOTO_SOURCE,
};
use crate::server::{ApiError, ApiResult};

/// Wikidata's item for a human being, which a person's entry is an instance of.
const HUMAN: &str = "Q5";

#[derive(Deserialize)]
pub struct NotableQuery {
    name: String,
    #[serde(default)]
    company: String,
    /// 1 to take only a person whose Wikipedia entry names the company; otherwise the only person with the name will do.
    #[serde(default)]
    strict: Option<u8>,
}

struct Person {
    id: String,
    image: Option<String>,
    article: Option<String>,
    text: String,
}

/// The photo of the notable person with the contact's name, from Wikipedia. 404 when there is none, or when more than
/// one person could be meant.
pub async fn notable_photo(Query(query): Query<NotableQuery>) -> ApiResult {
    let name = query.name.trim();
    if name.split_whitespace().count() < 2 || name.chars().count() > 120 {
        return Err(ApiError::BadRequest("Give the person's full name."));
    }
    let people = people_named(name).await.map_err(|reason| {
        eprintln!("Could not look {name} up on Wikipedia: {reason}");
        ApiError::Failed(StatusCode::BAD_GATEWAY, "Wikipedia could not be reached.")
    })?;
    let company = normalized_company(&query.company);
    let with_company: Vec<&Person> = people.iter().filter(|person| mentions(&person.text, &company)).collect();
    let chosen = match (with_company.as_slice(), people.as_slice()) {
        ([one], _) => Some(*one),
        ([], [only]) if query.strict != Some(1) => Some(only),
        _ => None,
    };
    let not_found = ApiError::Failed(StatusCode::NOT_FOUND, "No photo found on Wikipedia.");
    let Some(person) = chosen else { return Err(not_found) };
    let Some((bytes, content_type)) = portrait(person).await else { return Err(not_found) };
    let page = person.article.clone().unwrap_or_else(|| format!("https://www.wikidata.org/wiki/{}", person.id));
    let headers = [
        (header::CONTENT_TYPE, content_type.to_string()),
        (header::CACHE_CONTROL, "no-store".to_string()),
        (PHOTO_SOURCE, "wikipedia".to_string()),
        (PHOTO_PAGE, page),
        (PHOTO_FOR, name.to_string()),
    ];
    Ok((headers, bytes).into_response())
}

/// Whether a person's description or article mentions the company, as whole words.
fn mentions(text: &str, company: &str) -> bool {
    if company.is_empty() {
        return false;
    }
    let words = |value: &str| format!(" {} ", value.to_lowercase().chars().map(|c| if c.is_alphanumeric() || c == '&' { c } else { ' ' })
        .collect::<String>().split_whitespace().collect::<Vec<_>>().join(" "));
    words(text).contains(&words(company))
}

/// The people on Wikidata with exactly this name who have a portrait or a Wikipedia article with an image, with what
/// is said about them: their description, employers, and the start of their English article.
async fn people_named(name: &str) -> Result<Vec<Person>, String> {
    let search = url::Url::parse_with_params("https://www.wikidata.org/w/api.php", &[
        ("action", "wbsearchentities"), ("search", name), ("language", "en"), ("type", "item"), ("limit", "10"), ("format", "json"),
    ]).map_err(|error| error.to_string())?;
    let results = wikidata_json(&search).await?;
    let wanted = name.to_lowercase();
    let ids: Vec<&str> = results["search"].as_array().into_iter().flatten()
        .filter(|item| item["label"].as_str().is_some_and(|label| label.to_lowercase() == wanted))
        .filter_map(|item| item["id"].as_str()).collect();
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let entities = url::Url::parse_with_params("https://www.wikidata.org/w/api.php", &[
        ("action", "wbgetentities"), ("ids", ids.join("|").as_str()), ("props", "claims|descriptions|sitelinks"), ("languages", "en"),
        ("sitefilter", "enwiki"), ("format", "json"),
    ]).map_err(|error| error.to_string())?;
    let entities = wikidata_json(&entities).await?;
    let mut people = Vec::new();
    for id in ids {
        let entity = &entities["entities"][id];
        let claims = &entity["claims"];
        let is_human = claims["P31"].as_array().into_iter().flatten().any(|claim| claim["mainsnak"]["datavalue"]["value"]["id"] == HUMAN);
        if !is_human {
            continue;
        }
        let title = entity["sitelinks"]["enwiki"]["title"].as_str();
        let mut text = entity["descriptions"]["en"]["value"].as_str().unwrap_or_default().to_string();
        for employer in employer_names(claims).await {
            text.push_str(" | ");
            text.push_str(&employer);
        }
        let mut article_image = None;
        if let Some(title) = title {
            if let Ok((extract, image)) = article_summary(title).await {
                text.push_str(" | ");
                text.push_str(&extract);
                article_image = image;
            }
        }
        let image = current_claim(&claims["P18"]).map(|file| commons_address(&file)).or(article_image);
        if image.is_none() {
            continue;
        }
        let article = title.map(|title| format!("https://en.wikipedia.org/wiki/{}", urlencoding::encode(&title.replace(' ', "_"))));
        people.push(Person { id: id.to_string(), image, article, text });
    }
    Ok(people)
}

/// The names of the person's employers (P108) and the organizations they are a member of (P463).
async fn employer_names(claims: &Value) -> Vec<String> {
    let ids: Vec<&str> = ["P108", "P463"].iter().flat_map(|property| claims[*property].as_array().into_iter().flatten())
        .filter_map(|claim| claim["mainsnak"]["datavalue"]["value"]["id"].as_str()).take(20).collect();
    if ids.is_empty() {
        return Vec::new();
    }
    let Ok(url) = url::Url::parse_with_params("https://www.wikidata.org/w/api.php", &[
        ("action", "wbgetentities"), ("ids", ids.join("|").as_str()), ("props", "labels"), ("languages", "en|mul"), ("format", "json"),
    ]) else { return Vec::new() };
    let Ok(entities) = wikidata_json(&url).await else { return Vec::new() };
    ids.iter().filter_map(|id| {
        let labels = &entities["entities"][*id]["labels"];
        labels["en"]["value"].as_str().or(labels["mul"]["value"].as_str()).map(str::to_string)
    }).collect()
}

/// The start of a person's English Wikipedia article, and the address of its lead image at avatar size.
async fn article_summary(title: &str) -> Result<(String, Option<String>), String> {
    let url = url::Url::parse(&format!("https://en.wikipedia.org/api/rest_v1/page/summary/{}", urlencoding::encode(&title.replace(' ', "_"))))
        .map_err(|error| error.to_string())?;
    let summary = wikidata_json(&url).await?;
    let extract = summary["extract"].as_str().unwrap_or_default().to_string();
    let image = summary["thumbnail"]["source"].as_str()
        .filter(|address| address.starts_with("https://upload.wikimedia.org/"))
        .filter(|address| !address.to_ascii_lowercase().contains(".svg"))
        .map(|address| at_width(address, 512));
    Ok((extract, image))
}

/// A Commons file rendered at avatar size.
fn commons_address(file: &str) -> String {
    format!("https://commons.wikimedia.org/wiki/Special:FilePath/{}?width=512", urlencoding::encode(&file.replace(' ', "_")))
}

/// A Wikimedia thumbnail address asked for at another width: thumbnails end in "/<width>px-<name>".
fn at_width(address: &str, width: u32) -> String {
    match address.rsplit_once('/') {
        Some((path, name)) if name.contains("px-") => {
            let rest = &name[name.find("px-").map_or(0, |at| at + 3)..];
            format!("{path}/{width}px-{rest}")
        }
        _ => address.to_string(),
    }
}

async fn portrait(person: &Person) -> Option<(Vec<u8>, &'static str)> {
    let url = url::Url::parse(person.image.as_deref()?).ok()?;
    let (bytes, _) = fetch(&url, Limit::Refuse(MAX_ICON_BYTES)).await.ok()??;
    let (content_type, _) = image_type(&bytes)?;
    Some((bytes, content_type))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_company_as_whole_words() {
        assert!(mentions("Mazin Gilbert is an electrical engineer with Google.", &normalized_company("Google LLC")));
        assert!(mentions("American executive | AT&T", &normalized_company("AT&T Inc.")));
        assert!(!mentions("Works at Googleplex Tours", &normalized_company("Google")));
        assert!(!mentions("Anything", ""));
    }

    #[test]
    fn asks_for_thumbnails_at_another_width() {
        assert_eq!(
            at_width("https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Jane_Doe.jpg/320px-Jane_Doe.jpg", 512),
            "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Jane_Doe.jpg/512px-Jane_Doe.jpg"
        );
    }
}
