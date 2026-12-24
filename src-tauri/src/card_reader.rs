//! `POST /api/llm/read-card`: reads a business card with the user's chosen language model and returns the contact
//! fields it found, in the shape the client edits and `POST /api/contacts` accepts.
//!
//! The client sends one or two JPEG, PNG or WebP images (the card's front and back), base64-encoded. Both providers
//! answer in JSON constrained to one schema: Claude through structured outputs (`output_config.format`), ChatGPT
//! through a strict structured response format. (Current Claude models refuse a forced tool call, so that is not used.)

use std::time::Duration;

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Map, Value};

use crate::card_scans::image_type;
use crate::llm::{anthropic_request, send, with_fallbacks, Provider, OPENAI_API};
use crate::server::{no_store, ApiError, ApiResult, AppState};

/// Two images of at most 1 MB each, base64-encoded, with room for the JSON around them.
pub const MAX_REQUEST_BYTES: usize = 2_900_000;
const MAX_IMAGE_BYTES: usize = 1_000_000;
const MAX_IMAGES: usize = 2;
const READ_TIMEOUT: Duration = Duration::from_secs(120);
/// Room for the model's thinking, which current Claude models always do, as well as the answer.
const MAX_TOKENS: u32 = 16000;

const INSTRUCTIONS: &str = "You read business cards for a contacts app. The images show one card: when there are two, \
they are its front and back. Record only what is printed on the card, copied exactly; never guess or add details. \
Use an empty string, or an empty list, for anything the card does not show.

- Split the person's name into its parts. title is a prefix such as Dr. or Ms.; generation is a suffix such as Jr. or III. \
Put credentials such as PhD or CPA in generation.
- mobilePhone is a number labelled mobile, cell, or M. Other phone numbers labelled office, direct, main, tel, T, or not \
labelled at all go in businessPhones. Keep the number as printed, including any country code and extension.
- businessHomePage is the company or personal website.
- businessAddress is the street address printed on the card, split into its parts. Put every street line in street, \
separated by a newline. Fill countryOrRegion only when the card prints a country. When the card shows no \
address, leave every part of businessAddress empty.
- otherDetails lists anything else that is useful for reaching the person, each with its label: fax numbers \
(\"Fax: …\"), social media profiles (\"LinkedIn: …\"), and so on. Leave out slogans and descriptions of the business.
- isBusinessCard is false when the images do not show a business card or contact card.";

/// A string, empty when the card does not show it. Not nullable: Claude's structured outputs allow only 16 fields of
/// more than one type in a schema, and [`contact_fields`] drops empty strings anyway.
fn optional_string(description: &str) -> Value {
    json!({ "type": "string", "description": format!("{description}; empty if not on the card") })
}

fn string_list(description: &str) -> Value {
    json!({ "type": "array", "items": { "type": "string" }, "description": description })
}

/// The answer's schema. Every property is required and nothing else is allowed, as OpenAI's strict mode demands.
fn schema() -> Value {
    let address = json!({
        "type": "object",
        "description": "Street address",
        "additionalProperties": false,
        "required": ["street", "city", "state", "postalCode", "countryOrRegion"],
        "properties": {
            "street": optional_string("Street lines, separated by newlines"),
            "city": optional_string("City"),
            "state": optional_string("State, province, or region"),
            "postalCode": optional_string("Postal or ZIP code"),
            "countryOrRegion": optional_string("Country, only when printed"),
        },
    });
    let properties = json!({
        "isBusinessCard": { "type": "boolean", "description": "Whether the images show a business card" },
        "title": optional_string("Name prefix, such as Dr."),
        "givenName": optional_string("First name"),
        "middleName": optional_string("Middle name or initial"),
        "surname": optional_string("Last name"),
        "generation": optional_string("Name suffix or credentials, such as Jr. or PhD"),
        "nickName": optional_string("Nickname or preferred name, when printed separately"),
        "companyName": optional_string("Company or organization"),
        "jobTitle": optional_string("Job title"),
        "department": optional_string("Department or division"),
        "emailAddresses": string_list("Email addresses"),
        "mobilePhone": optional_string("Mobile phone number"),
        "businessPhones": string_list("Office and other work phone numbers"),
        "businessHomePage": optional_string("Website"),
        "businessAddress": address,
        "otherDetails": string_list("Other ways to reach the person, each with its label, such as \"Fax: …\""),
    });
    let required: Vec<&String> = properties.as_object().map(|map| map.keys().collect()).unwrap_or_default();
    json!({ "type": "object", "additionalProperties": false, "required": required, "properties": properties })
}

#[derive(Deserialize)]
pub struct ReadCardRequest {
    /// Base64-encoded images.
    images: Vec<String>,
}

struct CardImage {
    media_type: &'static str,
    data: String,
}

pub async fn read_card(State(state): State<AppState>, Json(request): Json<ReadCardRequest>) -> ApiResult {
    if request.images.is_empty() || request.images.len() > MAX_IMAGES {
        return Err(ApiError::BadRequest("Send one or two images of the card."));
    }
    let mut images = Vec::with_capacity(request.images.len());
    for data in request.images {
        let bytes = STANDARD.decode(&data).map_err(|_| ApiError::BadRequest("The card image is not valid base64."))?;
        if bytes.len() > MAX_IMAGE_BYTES {
            return Err(ApiError::BadRequest("The card image is too large."));
        }
        let (media_type, _) = image_type(&bytes).ok_or(ApiError::BadRequest("Card images must be JPEG, PNG, or WebP."))?;
        images.push(CardImage { media_type, data });
    }

    let connection = state.llm.connection(None).await?;
    let model = connection
        .model
        .clone()
        .ok_or(ApiError::Failed(StatusCode::CONFLICT, "Choose a model in Settings → AI agent first."))?;
    let http = state.llm.http();
    let answer = match connection.provider {
        Provider::Anthropic => ask_claude(http, &connection.api_key, &model, &images).await?,
        Provider::Openai => ask_chatgpt(http, &connection.api_key, &model, &images).await?,
    };
    let is_business_card = answer["isBusinessCard"].as_bool().unwrap_or(true);
    Ok(no_store(json!({ "isBusinessCard": is_business_card, "contact": contact_fields(&answer) })))
}

async fn ask_claude(http: &reqwest::Client, api_key: &str, model: &str, images: &[CardImage]) -> Result<Value, ApiError> {
    let mut content: Vec<Value> = images
        .iter()
        .map(|image| json!({ "type": "image", "source": { "type": "base64", "media_type": image.media_type, "data": image.data } }))
        .collect();
    content.push(json!({ "type": "text", "text": "Record the contact details on this business card." }));
    let mut body = claude_body(model, content);
    let request = anthropic_request(http, reqwest::Method::POST, "/messages", api_key).timeout(READ_TIMEOUT);
    let request = with_fallbacks(request, &mut body, model);
    let response = send(request.json(&body), Provider::Anthropic).await?;
    match response["stop_reason"].as_str() {
        Some("refusal") => return Err(ApiError::Upstream(StatusCode::UNPROCESSABLE_ENTITY, "Claude declined to read this card.".into())),
        Some("max_tokens") => return Err(ApiError::Upstream(StatusCode::BAD_GATEWAY, "Claude's answer was cut off. Try again.".into())),
        _ => {}
    }
    // The answer is the JSON in the text blocks; thinking blocks come before it.
    let text: String = response["content"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|block| block["type"] == "text")
        .filter_map(|block| block["text"].as_str())
        .collect();
    serde_json::from_str(&text)
        .map_err(|_| ApiError::Upstream(StatusCode::BAD_GATEWAY, "Claude did not return the card's details. Try again.".into()))
}

/// The Messages API request: the card's images, with the answer constrained to [`schema`].
fn claude_body(model: &str, content: Vec<Value>) -> Value {
    let mut body = json!({
        "model": model,
        "max_tokens": MAX_TOKENS,
        "system": INSTRUCTIONS,
        "messages": [{ "role": "user", "content": content }],
        "output_config": { "format": { "type": "json_schema", "schema": schema() } },
    });
    // Reading a card is a simple extraction, and the user is waiting: the Claude 5 models think less at low effort.
    if ["claude-opus-5", "claude-sonnet-5", "claude-haiku-5", "claude-fable-5", "claude-mythos-5"].iter().any(|family| model.starts_with(family)) {
        body["output_config"]["effort"] = json!("low");
    }
    body
}

async fn ask_chatgpt(http: &reqwest::Client, api_key: &str, model: &str, images: &[CardImage]) -> Result<Value, ApiError> {
    let mut content = vec![json!({ "type": "text", "text": "Record the contact details on this business card." })];
    content.extend(images.iter().map(|image| {
        json!({ "type": "image_url", "image_url": { "url": format!("data:{};base64,{}", image.media_type, image.data), "detail": "high" } })
    }));
    let body = json!({
        "model": model,
        "messages": [{ "role": "system", "content": INSTRUCTIONS }, { "role": "user", "content": content }],
        "response_format": { "type": "json_schema", "json_schema": { "name": "business_card", "strict": true, "schema": schema() } },
    });
    let request = http.post(format!("{OPENAI_API}/chat/completions")).bearer_auth(api_key).timeout(READ_TIMEOUT);
    let response = send(request.json(&body), Provider::Openai).await?;
    let message = &response["choices"][0]["message"];
    if message["refusal"].is_string() {
        return Err(ApiError::Upstream(StatusCode::UNPROCESSABLE_ENTITY, "ChatGPT declined to read this card.".into()));
    }
    message["content"]
        .as_str()
        .and_then(|text| serde_json::from_str(text).ok())
        .ok_or_else(|| ApiError::Upstream(StatusCode::BAD_GATEWAY, "ChatGPT did not return the card's details. Try again.".into()))
}

/// Longest text kept from one field: far more than a card holds, but it stops a runaway answer.
const MAX_FIELD_CHARS: usize = 500;
const MAX_LIST_ITEMS: usize = 10;

fn text(value: &Value) -> Option<String> {
    let text = value.as_str()?.trim();
    (!text.is_empty()).then(|| text.chars().take(MAX_FIELD_CHARS).collect())
}

fn texts(value: &Value) -> Vec<String> {
    value.as_array().into_iter().flatten().filter_map(text).take(MAX_LIST_ITEMS).collect()
}

/// The model's answer as contact fields, leaving out anything empty so that only what the card shows is filled in.
fn contact_fields(answer: &Value) -> Value {
    let mut contact = Map::new();
    for key in [
        "title", "givenName", "middleName", "surname", "generation", "nickName", "companyName", "jobTitle", "department",
        "mobilePhone", "businessHomePage",
    ] {
        if let Some(value) = text(&answer[key]) {
            contact.insert(key.into(), value.into());
        }
    }
    let emails: Vec<Value> = texts(&answer["emailAddresses"])
        .into_iter()
        .filter(|address| address.contains('@'))
        .map(|address| json!({ "name": null, "address": address }))
        .collect();
    if !emails.is_empty() {
        contact.insert("emailAddresses".into(), emails.into());
    }
    let phones = texts(&answer["businessPhones"]);
    if !phones.is_empty() {
        contact.insert("businessPhones".into(), phones.into());
    }
    // Every part is a string, empty when the card does not show it: the contacts API takes only a complete address.
    let address: Map<String, Value> = ["street", "city", "state", "postalCode", "countryOrRegion"]
        .into_iter()
        .map(|key| (key.to_string(), text(&answer["businessAddress"][key]).unwrap_or_default().into()))
        .collect();
    if address.values().any(|value| value != "") {
        contact.insert("businessAddress".into(), address.into());
    }
    let other = texts(&answer["otherDetails"]);
    if !other.is_empty() {
        contact.insert("personalNotes".into(), other.join("\n").into());
    }
    contact.into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_what_the_card_shows() {
        let answer = json!({
            "isBusinessCard": true,
            "title": null, "givenName": " Ada ", "middleName": "", "surname": "Lovelace", "generation": null,
            "nickName": null, "companyName": "Analytical Engines", "jobTitle": "Programmer", "department": null,
            "emailAddresses": ["ada@example.com", "not an email"], "mobilePhone": "+44 20 7946 0000",
            "businessPhones": [], "businessHomePage": "example.com",
            "businessAddress": { "street": "12 St James's Square", "city": "London", "state": null, "postalCode": "SW1Y 4JH", "countryOrRegion": null },
            "otherDetails": ["Fax: +44 20 7946 0001"],
        });
        assert_eq!(
            contact_fields(&answer),
            json!({
                "givenName": "Ada", "surname": "Lovelace", "companyName": "Analytical Engines", "jobTitle": "Programmer",
                "mobilePhone": "+44 20 7946 0000", "businessHomePage": "example.com",
                "emailAddresses": [{ "name": null, "address": "ada@example.com" }],
                "businessAddress": { "street": "12 St James's Square", "city": "London", "state": "", "postalCode": "SW1Y 4JH", "countryOrRegion": "" },
                "personalNotes": "Fax: +44 20 7946 0001",
            })
        );
    }

    #[test]
    fn leaves_out_an_empty_address() {
        let answer = json!({ "businessAddress": { "street": " ", "city": null } });
        assert_eq!(contact_fields(&answer), json!({}));
    }

    #[test]
    fn claude_answers_through_structured_outputs() {
        let body = claude_body("claude-opus-5-5", vec![json!({ "type": "text", "text": "card" })]);
        assert!(body.get("tool_choice").is_none() && body.get("tools").is_none());
        assert_eq!(body["output_config"]["format"]["type"], "json_schema");
        assert_eq!(body["output_config"]["format"]["schema"], schema());
        assert_eq!(body["output_config"]["effort"], "low");
        // Older models may not take an effort setting.
        assert!(claude_body("claude-opus-4-8", vec![])["output_config"].get("effort").is_none());
        // Every object forbids extra properties, as both providers' strict modes require.
        assert_eq!(schema()["properties"]["businessAddress"]["additionalProperties"], false);
    }

    /// What the card reader fills in must pass the same check as any new contact, or creating the contact fails.
    #[test]
    fn fills_in_a_contact_the_server_accepts() {
        let answer = json!({
            "givenName": "Ada", "surname": "Lovelace", "emailAddresses": ["ada@example.com"], "businessPhones": ["+44 20 7946 0000"],
            "businessAddress": { "street": "12 St James's Square", "city": "London", "state": "", "postalCode": "", "countryOrRegion": "" },
            "otherDetails": ["Fellow of the Royal Society"],
        });
        let contact = contact_fields(&answer);
        assert!(crate::contacts::contact_changes(contact.clone()).is_some(), "rejected: {contact}");
    }

    /// Claude rejects a schema with more than 16 fields of more than one type; this one needs none.
    #[test]
    fn schema_has_no_union_types() {
        fn unions(value: &Value) -> usize {
            match value {
                Value::Object(map) => {
                    let here = usize::from(map.contains_key("anyOf") || map.get("type").is_some_and(Value::is_array));
                    here + map.values().map(unions).sum::<usize>()
                }
                Value::Array(items) => items.iter().map(unions).sum(),
                _ => 0,
            }
        }
        assert_eq!(unions(&schema()), 0);
    }

    #[test]
    fn schema_requires_every_property() {
        let schema = schema();
        let properties = schema["properties"].as_object().unwrap().len();
        assert_eq!(schema["required"].as_array().unwrap().len(), properties);
    }
}
