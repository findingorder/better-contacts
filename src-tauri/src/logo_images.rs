//! `GET /api/photos/logos?from=site|commons&domains=…&company=…`: every image that could be a company's logo, for
//! Find Image to show one at a time, where `/api/photos/logo` gives only the best one.
//!
//! - `site`: each large enough icon on the company's website, the picture its home page gives for sharing, and the
//!   official logo on Wikimedia Commons that the built-in directory or a local update names.
//! - `commons`: files on Wikimedia Commons found by searching for "<company> logo", rendered as PNG or JPEG
//!   thumbnails. Free, with no key, and Commons holds logos of most companies, old and new.
//!
//! Identical images are sent once. The answer is `{"photos": [{image (base64), type, page, for}]}`.

use axum::extract::{Query, State};
use base64::Engine as _;
use serde::Deserialize;
use serde_json::json;

use crate::card_scans::image_type;
use crate::company_logos::{fetch, known_logo, logo_domains, site_images, wikidata_json, FoundLogo, Limit, MAX_ICON_BYTES};
use crate::server::{no_store, ApiError, ApiResult, AppState};

/// Commons files asked for per search; some are not images of the logo, and the user passes over those.
const COMMONS_RESULTS: usize = 12;

#[derive(Deserialize)]
pub struct LogoImagesQuery {
    from: String,
    #[serde(default)]
    domains: String,
    #[serde(default)]
    company: String,
}

pub async fn logo_images(State(state): State<AppState>, Query(query): Query<LogoImagesQuery>) -> ApiResult {
    let company = query.company.trim();
    if company.chars().count() > 200 {
        return Err(ApiError::BadRequest("The company name is too long."));
    }
    let mut found: Vec<(FoundLogo, String)> = Vec::new();
    match query.from.as_str() {
        "site" => {
            for domain in logo_domains(&query.domains, company).into_iter().take(2) {
                for image in site_images(&domain).await {
                    found.push((image, domain.clone()));
                }
                if let Ok(Some(image)) = known_logo(&state, &domain).await {
                    found.push((image, domain.clone()));
                }
            }
        }
        "commons" if !company.is_empty() => {
            match commons_logos(company).await {
                Ok(images) => found.extend(images.into_iter().map(|image| (image, company.to_string()))),
                Err(reason) => eprintln!("Could not search Wikimedia Commons for the {company} logo: {reason}"),
            }
        }
        "commons" => {}
        _ => return Err(ApiError::BadRequest("Unknown place to look for logos.")),
    }
    let mut photos = Vec::new();
    let mut seen: Vec<&[u8]> = Vec::new();
    for ((bytes, content_type, page), for_) in &found {
        if seen.contains(&bytes.as_slice()) {
            continue;
        }
        seen.push(bytes);
        photos.push(json!({
            "image": base64::engine::general_purpose::STANDARD.encode(bytes), "type": content_type, "page": page, "for": for_,
        }));
    }
    Ok(no_store(json!({ "photos": photos })))
}

/// Logo files on Wikimedia Commons for the company, best match first, as thumbnails 1024 pixels wide.
async fn commons_logos(company: &str) -> Result<Vec<FoundLogo>, String> {
    let search = format!("{company} logo");
    let limit = COMMONS_RESULTS.to_string();
    let address = url::Url::parse_with_params("https://commons.wikimedia.org/w/api.php", &[
        ("action", "query"), ("format", "json"), ("generator", "search"), ("gsrsearch", search.as_str()), ("gsrnamespace", "6"),
        ("gsrlimit", limit.as_str()), ("prop", "imageinfo"), ("iiprop", "url|mime"), ("iiurlwidth", "1024"),
    ]).map_err(|error| error.to_string())?;
    let answer = wikidata_json(&address).await?;
    let mut files: Vec<(i64, String, String)> = answer["query"]["pages"].as_object().into_iter().flatten()
        .filter_map(|(_, page)| {
            let info = page["imageinfo"].get(0)?;
            let mime = info["mime"].as_str().unwrap_or_default();
            // Images only: no PDFs, videos, or sound.
            if !mime.starts_with("image/") {
                return None;
            }
            let thumbnail = info["thumburl"].as_str().or_else(|| info["url"].as_str())?.to_string();
            let page_address = info["descriptionurl"].as_str().unwrap_or_default().to_string();
            Some((page["index"].as_i64().unwrap_or(i64::MAX), thumbnail, page_address))
        })
        .collect();
    files.sort_by_key(|(index, _, _)| *index);
    let tasks: Vec<_> = files.into_iter().map(|(_, thumbnail, page)| tokio::spawn(async move {
        let url = url::Url::parse(&thumbnail).ok()?;
        let (bytes, _) = fetch(&url, Limit::Refuse(MAX_ICON_BYTES)).await.ok().flatten()?;
        let (content_type, _) = image_type(&bytes)?;
        Some((bytes, content_type, page))
    })).collect();
    let mut found = Vec::new();
    for task in tasks {
        if let Ok(Some(image)) = task.await {
            found.push(image);
        }
    }
    Ok(found)
}
