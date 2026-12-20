//! `POST /api/llm/read-card`: reads a business card with the user's chosen language model and returns the contact
//! fields it found, in the shape the client edits and `POST /api/contacts` accepts.
//!
//! The client sends one or two JPEG, PNG or WebP images (the card's front and back), base64-encoded. Both providers
//! answer through a JSON schema: Claude by a tool it must call, ChatGPT by a structured response format.

use std::time::Duration;

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Map, Value};

use crate::card_scans::image_type;
use crate::llm::{anthropic_request, send, Provider, OPENAI_API};
use crate::server::{no_store, ApiError, ApiResult, AppState};

/// Two images of at most 1 MB each, base64-encoded, with room for the JSON around them.
pub const MAX_REQUEST_BYTES: usize = 2_900_000;
const MAX_IMAGE_BYTES: usize = 1_000_000;
const MAX_IMAGES: usize = 2;
const READ_TIMEOUT: Duration = Duration::from_secs(120);
const MAX_TOKENS: u32 = 4096;
const TOOL_NAME: &str = "record_contact";

const INSTRUCTIONS: &str = "You read business cards for a contacts app. The images show one card: when there are two, \
they are its front and back. Record only what is printed on the card, copied exactly; never guess or add details. \
Use null, or an empty list, for anything the card does not show.

- Split the person's name into its parts. title is a prefix such as Dr. or Ms.; generation is a suffix such as Jr. or III. \
Put credentials such as PhD or CPA in generation.
- mobilePhone is a number labelled mobile, cell, or M. Other phone numbers labelled office, direct, main, tel, T, or not \
labelled at all go in businessPhones. Keep the number as printed, including any country code and extension.
- businessHomePage is the company or personal website.
- businessAddress is the street address printed on the card, split into its parts. Put every street line in street, \
separated by a newline. Fill countryOrRegion only when the card prints a country.
- otherDetails lists anything else that is useful for reaching the person, each with its label: fax numbers \
(\"Fax: …\"), social media profiles (\"LinkedIn: …\"), and so on. Leave out slogans and descriptions of the business.
- isBusinessCard is false when the images do not show a business card or contact card.";

fn nullable_string(description: &str) -> Value {
    json!({ "type": ["string", "null"], "description": description })
}

fn string_list(description: &str) -> Value {
    json!({ "type": "array", "items": { "type": "string" }, "description": description })
}

/// The answer's schema. Every property is required and nothing else is allowed, as OpenAI's strict mode demands.
fn schema() -> Value {
    let address = json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["street", "city", "state", "postalCode", "countryOrRegion"],
        "properties": {
            "street": nullable_string("Street lines, separated by newlines"),
            "city": nullable_string("City"),
            "state": nullable_string("State, province, or region"),
            "postalCode": nullable_string("Postal or ZIP code"),
            "countryOrRegion": nullable_string("Country, only when printed"),
        },
    });
    let properties = json!({
        "isBusinessCard": { "type": "boolean", "description": "Whether the images show a business card" },
        "title": nullable_string("Name prefix, such as Dr."),
        "givenName": nullable_string("First name"),
        "middleName": nullable_string("Middle name or initial"),
        "surname": nullable_string("Last name"),
        "generation": nullable_string("Name suffix or credentials, such as Jr. or PhD"),
        "nickName": nullable_string("Nickname or preferred name, when printed separately"),
        "companyName": nullable_string("Company or organization"),
        "jobTitle": nullable_string("Job title"),
        "department": nullable_string("Department or division"),
        "emailAddresses": string_list("Email addresses"),
        "mobilePhone": nullable_string("Mobile phone number"),
        "businessPhones": string_list("Office and other work phone numbers"),
        "businessHomePage": nullable_string("Website"),
        "businessAddress": { "anyOf": [address, { "type": "null" }], "description": "Street address" },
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
        .ok_or(ApiError::Failed(StatusCode::CONFLICT, "Choose a model in Settings → AI model first."))?;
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
    let body = json!({
        "model": model,
        "max_tokens": MAX_TOKENS,
        "system": INSTRUCTIONS,
        "messages": [{ "role": "user", "content": content }],
        "tools": [{ "name": TOOL_NAME, "description": "Records the contact details printed on a business card.", "input_schema": schema() }],
        "tool_choice": { "type": "tool", "name": TOOL_NAME },
    });
    let request = anthropic_request(http, reqwest::Method::POST, "/messages", api_key).timeout(READ_TIMEOUT);
    let response = send(request.json(&body), Provider::Anthropic).await?;
    if response["stop_reason"] == "refusal" {
        return Err(ApiError::Upstream(StatusCode::UNPROCESSABLE_ENTITY, "Claude declined to read this card.".into()));
    }
    response["content"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|block| block["type"] == "tool_use" && block["name"] == TOOL_NAME)
        .map(|block| block["input"].clone())
        .ok_or_else(|| ApiError::Upstream(StatusCode::BAD_GATEWAY, "Claude did not return the card's details. Try again.".into()))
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
    let address: Map<String, Value> = ["street", "city", "state", "postalCode", "countryOrRegion"]
        .into_iter()
        .map(|key| (key.to_string(), text(&answer["businessAddress"][key]).map_or(Value::Null, Value::from)))
        .collect();
    if address.values().any(|value| !value.is_null()) {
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
                "businessAddress": { "street": "12 St James's Square", "city": "London", "state": null, "postalCode": "SW1Y 4JH", "countryOrRegion": null },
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
    fn schema_requires_every_property() {
        let schema = schema();
        let properties = schema["properties"].as_object().unwrap().len();
        assert_eq!(schema["required"].as_array().unwrap().len(), properties);
    }
}
