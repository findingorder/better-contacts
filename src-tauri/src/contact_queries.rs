//! The tools the Ask panel's AI agent uses to look through the user's contacts: `query_contacts` filters, counts,
//! sorts, and groups them, and `get_contact` gives one contact's every detail. The contacts are read from Outlook once
//! per question, the first time the agent asks, and only the results it asks for are sent to it.

use std::cmp::Ordering;
use std::collections::BTreeMap;

use serde_json::{json, Map, Value};

use crate::graph::GRAPH_BASE;
use crate::server::{ApiError, AppState};

/// The fields each contact has for the agent, which filters, sorting, grouping, and `fields` may name. An address
/// field may be named whole or by part, such as `businessAddress.city`.
pub const FIELDS: &[&str] = &[
    "id", "name", "title", "givenName", "middleName", "surname", "nickname", "jobTitle", "department", "company",
    "profession", "officeLocation", "manager", "assistant", "emails", "mobilePhone", "businessPhones", "homePhones",
    "businessAddress", "homeAddress", "otherAddress", "website", "birthday", "spouse", "children", "categories",
    "imAddresses", "notes", "favorite", "lastModified",
];

const ADDRESS_PARTS: &[&str] = &["street", "city", "state", "postalCode", "country"];

/// Contacts sent in one answer, at most, and by default.
const MAX_RESULTS: usize = 200;
const DEFAULT_RESULTS: usize = 25;
/// Groups sent in one answer, at most.
const MAX_GROUPS: usize = 100;
/// The longest answer sent back to the agent, in characters: long notes are what make answers large.
const MAX_ANSWER_CHARS: usize = 80_000;

/// The tools as Claude takes them; ChatGPT's function definitions are made from the same schemas.
pub fn tool_definitions() -> Vec<Value> {
    let field_list = FIELDS.join(", ");
    vec![
        json!({
            "name": "query_contacts",
            "description": format!(
                "Search the user's contacts (all of them, from Outlook) and count, list, sort, or group the ones that match. \
                 Use it for any question about their contacts: how many have a first name, who works at a company, who lives \
                 in a city, which contacts lack an email address, the most common companies, and so on. With no filters it \
                 covers every contact. The answer always gives the number of matches; list only as many contacts as needed. \
                 Matching ignores case. Fields: {field_list}. Address fields can be named by part: businessAddress.city, \
                 homeAddress.state, otherAddress.country, and so on (parts: street, city, state, postalCode, country). \
                 emails, phones, children, categories, and imAddresses hold several values: a filter matches if any value does. \
                 birthday and lastModified are dates as YYYY-MM-DD (birthday may lack a year: --MM-DD), so a birthday in March \
                 is birthday contains \"-03-\". favorite is \"true\" or \"false\"."
            ),
            "input_schema": {
                "type": "object",
                "properties": {
                    "filters": {
                        "type": "array",
                        "description": "Conditions on fields. Leave out to cover every contact.",
                        "items": {
                            "type": "object",
                            "properties": {
                                "field": { "type": "string", "description": "A field name, or an address field and part." },
                                "op": { "type": "string", "enum": ["equals", "not_equals", "contains", "not_contains", "starts_with", "ends_with", "is_empty", "is_not_empty", "before", "after"] },
                                "value": { "type": "string", "description": "Not needed for is_empty and is_not_empty." }
                            },
                            "required": ["field", "op"]
                        }
                    },
                    "match": { "type": "string", "enum": ["all", "any"], "description": "Whether every filter must hold (all, the default) or any one." },
                    "group_by": { "type": "string", "description": "A field to count matching contacts by, such as company or businessAddress.city: the answer lists each value with its count, most first, instead of contacts." },
                    "fields": { "type": "array", "items": { "type": "string" }, "description": "The fields to give for each contact listed. Defaults to id, name, company, jobTitle, emails, mobilePhone." },
                    "sort_by": { "type": "string", "description": "A field to sort the contacts listed by. Defaults to name." },
                    "descending": { "type": "boolean" },
                    "limit": { "type": "integer", "description": "How many contacts to list, 0 to give only the count. Defaults to 25, at most 200." },
                    "offset": { "type": "integer", "description": "How many matching contacts to skip, to page through a long list." }
                }
            }
        }),
        json!({
            "name": "show_contact_images",
            "description": "Show the images (avatars) saved on some of the user's contacts as thumbnails in your reply, which the user \
                can click to crop and save as the image of the contact they have open. Use it to offer an image another contact \
                already has, such as the company logo on other contacts at the same company: find them first with \
                query_contacts (company contains, or starts with, a distinctive part of the company name, to catch similar \
                spellings). Contacts without an image are left out; the answer says which were shown, numbered in order, \
                and for Claude includes the images, so you can check them.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "ids": { "type": "array", "items": { "type": "string" }, "description": "Contact ids from query_contacts, at most 8." }
                },
                "required": ["ids"]
            }
        }),
        json!({
            "name": "get_contact",
            "description": "Every detail of one contact, notes included, by the id that query_contacts gives.",
            "input_schema": {
                "type": "object",
                "properties": { "id": { "type": "string" } },
                "required": ["id"]
            }
        }),
    ]
}

/// The user's contacts, each as the record the tools work on.
pub async fn load_contacts(state: &AppState) -> Result<Vec<Value>, ApiError> {
    let favorite = crate::contacts::favorite_extension_id();
    let expand = urlencoding::encode(&format!("extensions($filter=id eq '{favorite}')")).into_owned();
    let mut next = Some(format!(
        "/me/contacts?$top=200&$select=id,displayName,title,givenName,middleName,surname,nickName,jobTitle,department,\
         companyName,profession,officeLocation,manager,assistantName,emailAddresses,mobilePhone,businessPhones,homePhones,\
         businessAddress,homeAddress,otherAddress,businessHomePage,birthday,spouseName,children,categories,imAddresses,\
         personalNotes,lastModifiedDateTime&$orderby=displayName&$expand={expand}"
    ));
    let mut contacts = Vec::new();
    while let Some(path) = next.take() {
        let page = state.graph.get(&path).await?;
        for contact in page["value"].as_array().into_iter().flatten() {
            contacts.push(record(contact));
        }
        next = page["@odata.nextLink"].as_str().filter(|link| link.starts_with(GRAPH_BASE)).map(str::to_string);
    }
    Ok(contacts)
}

/// A Graph contact as the agent sees it: plain field names, empty fields left out.
fn record(contact: &Value) -> Value {
    let text = |key: &str| contact[key].as_str().map(str::trim).filter(|value| !value.is_empty()).map(|value| json!(value));
    let list = |key: &str| {
        let values: Vec<Value> = contact[key].as_array().into_iter().flatten()
            .filter_map(Value::as_str).map(str::trim).filter(|value| !value.is_empty()).map(|value| json!(value)).collect();
        (!values.is_empty()).then_some(Value::Array(values))
    };
    let address = |key: &str| {
        let source = &contact[key];
        let parts: Map<String, Value> = [("street", "street"), ("city", "city"), ("state", "state"), ("postalCode", "postalCode"), ("country", "countryOrRegion")]
            .into_iter()
            .filter_map(|(name, graph)| source[graph].as_str().map(str::trim).filter(|value| !value.is_empty()).map(|value| (name.to_string(), json!(value))))
            .collect();
        (!parts.is_empty()).then_some(Value::Object(parts))
    };
    let emails: Vec<Value> = contact["emailAddresses"].as_array().into_iter().flatten()
        .filter_map(|email| email["address"].as_str()).map(str::trim).filter(|value| !value.is_empty()).map(|value| json!(value)).collect();
    let favorite = contact["extensions"].as_array().into_iter().flatten().any(|extension| extension["favorite"] == Value::Bool(true));
    let name = text("displayName").or_else(|| {
        let joined = [contact["givenName"].as_str(), contact["surname"].as_str()].into_iter().flatten().collect::<Vec<_>>().join(" ");
        (!joined.trim().is_empty()).then(|| json!(joined.trim()))
    });
    let fields: [(&str, Option<Value>); 30] = [
        ("id", text("id")), ("name", name), ("title", text("title")), ("givenName", text("givenName")),
        ("middleName", text("middleName")), ("surname", text("surname")), ("nickname", text("nickName")),
        ("jobTitle", text("jobTitle")), ("department", text("department")), ("company", text("companyName")),
        ("profession", text("profession")), ("officeLocation", text("officeLocation")), ("manager", text("manager")),
        ("assistant", text("assistantName")), ("emails", (!emails.is_empty()).then_some(Value::Array(emails))),
        ("mobilePhone", text("mobilePhone")), ("businessPhones", list("businessPhones")), ("homePhones", list("homePhones")),
        ("businessAddress", address("businessAddress")), ("homeAddress", address("homeAddress")), ("otherAddress", address("otherAddress")),
        ("website", text("businessHomePage")), ("birthday", contact["birthday"].as_str().map(|day| json!(&day[..day.len().min(10)]))),
        ("spouse", text("spouseName")), ("children", list("children")), ("categories", list("categories")),
        ("imAddresses", list("imAddresses")), ("notes", text("personalNotes")), ("favorite", Some(json!(favorite))),
        ("lastModified", contact["lastModifiedDateTime"].as_str().map(|time| json!(&time[..time.len().min(10)]))),
    ];
    Value::Object(fields.into_iter().filter_map(|(key, value)| value.map(|value| (key.to_string(), value))).collect())
}

/// Runs one tool call: the answer for the agent, and a short line for the user saying what was looked up.
pub fn run_tool(name: &str, input: &Value, contacts: &[Value]) -> (Value, String) {
    match name {
        "query_contacts" => match query(input, contacts) {
            Ok(result) => result,
            Err(message) => (json!({ "error": message }), "Searched contacts: the search did not work".into()),
        },
        "get_contact" => {
            let id = input["id"].as_str().unwrap_or_default();
            match contacts.iter().find(|contact| contact["id"].as_str() == Some(id)) {
                Some(contact) => {
                    let name = contact["name"].as_str().unwrap_or("a contact");
                    (contact.clone(), format!("Read {name}’s details"))
                }
                None => (json!({ "error": "No contact has that id. Use an id that query_contacts gave." }), "Looked for a contact that was not found".into()),
            }
        }
        _ => (json!({ "error": format!("There is no tool named {name}.") }), format!("Tried an unknown tool, {name}")),
    }
}

struct Filter {
    field: String,
    op: String,
    value: String,
}

fn query(input: &Value, contacts: &[Value]) -> Result<(Value, String), String> {
    let mut filters = Vec::new();
    for filter in input["filters"].as_array().into_iter().flatten() {
        let field = known_field(filter["field"].as_str().unwrap_or_default())?;
        let op = filter["op"].as_str().unwrap_or("equals").to_string();
        if !["equals", "not_equals", "contains", "not_contains", "starts_with", "ends_with", "is_empty", "is_not_empty", "before", "after"].contains(&op.as_str()) {
            return Err(format!("Unknown op {op}."));
        }
        let value = match &filter["value"] {
            Value::String(value) => value.trim().to_lowercase(),
            Value::Null => String::new(),
            other => other.to_string().to_lowercase(),
        };
        filters.push(Filter { field, op, value });
    }
    let any = input["match"].as_str() == Some("any");
    let matched: Vec<&Value> = contacts.iter().filter(|contact| {
        filters.is_empty() || if any { filters.iter().any(|filter| holds(contact, filter)) } else { filters.iter().all(|filter| holds(contact, filter)) }
    }).collect();
    let described = describe(&filters, any);

    if let Some(group_by) = input["group_by"].as_str().filter(|field| !field.is_empty()) {
        let field = known_field(group_by)?;
        let mut counts: BTreeMap<String, (String, usize)> = BTreeMap::new();
        let mut without = 0;
        for contact in &matched {
            let values = values_of(contact, &field);
            if values.is_empty() { without += 1; }
            for value in values {
                let entry = counts.entry(value.to_lowercase()).or_insert((value.clone(), 0));
                entry.1 += 1;
            }
        }
        let mut groups: Vec<(String, usize)> = counts.into_values().collect();
        groups.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.to_lowercase().cmp(&b.0.to_lowercase())));
        let total_groups = groups.len();
        groups.truncate(MAX_GROUPS);
        let answer = json!({
            "total_contacts": contacts.len(), "matched": matched.len(), "group_by": field, "distinct_values": total_groups,
            "contacts_without_a_value": without,
            "groups": groups.into_iter().map(|(value, count)| json!({ "value": value, "count": count })).collect::<Vec<_>>(),
        });
        return Ok((answer, format!("Counted contacts{described} by {field}: {} found, {total_groups} values", matched.len())));
    }

    let mut listed = matched.clone();
    let sort_by = known_field(input["sort_by"].as_str().unwrap_or("name"))?;
    listed.sort_by(|a, b| compare(&values_of(a, &sort_by), &values_of(b, &sort_by)));
    if input["descending"].as_bool() == Some(true) { listed.reverse(); }
    let offset = input["offset"].as_u64().unwrap_or(0) as usize;
    let limit = input["limit"].as_u64().map_or(DEFAULT_RESULTS, |limit| (limit as usize).min(MAX_RESULTS));
    let fields: Vec<String> = match input["fields"].as_array() {
        Some(names) if !names.is_empty() => names.iter().filter_map(Value::as_str).map(known_field).collect::<Result<_, _>>()?,
        _ => ["id", "name", "company", "jobTitle", "emails", "mobilePhone"].map(String::from).to_vec(),
    };
    let mut answer_contacts: Vec<Value> = listed.iter().skip(offset).take(limit).map(|contact| pick(contact, &fields)).collect();
    let mut answer = json!({ "total_contacts": contacts.len(), "matched": matched.len(), "offset": offset, "contacts": answer_contacts });
    // A long answer is cut to fit, saying so, rather than sent whole.
    while answer.to_string().len() > MAX_ANSWER_CHARS && answer_contacts.len() > 1 {
        answer_contacts.truncate(answer_contacts.len() / 2);
        answer = json!({ "total_contacts": contacts.len(), "matched": matched.len(), "offset": offset, "contacts": answer_contacts,
            "note": "Fewer contacts are listed than asked for, to keep the answer short. Ask for fewer fields, or page with offset." });
    }
    Ok((answer, format!("Searched contacts{described}: {} found", matched.len())))
}

/// A field name the tools know, checked, so a mistyped one is reported to the agent rather than matching nothing.
fn known_field(name: &str) -> Result<String, String> {
    let name = name.trim();
    let (base, part) = name.split_once('.').map_or((name, None), |(base, part)| (base, Some(part)));
    let base = FIELDS.iter().find(|field| field.eq_ignore_ascii_case(base))
        .ok_or_else(|| format!("Unknown field {name}. Fields: {}.", FIELDS.join(", ")))?;
    match part {
        None => Ok(base.to_string()),
        Some(part) if base.ends_with("Address") => {
            let part = ADDRESS_PARTS.iter().find(|known| known.eq_ignore_ascii_case(part))
                .ok_or_else(|| format!("Unknown address part {part}. Parts: {}.", ADDRESS_PARTS.join(", ")))?;
            Ok(format!("{base}.{part}"))
        }
        Some(_) => Err(format!("Only address fields have parts, not {base}.")),
    }
}

/// A field's values on a contact, as text: several for a list, an address whole or one part of it.
fn values_of(contact: &Value, field: &str) -> Vec<String> {
    let (base, part) = field.split_once('.').map_or((field, None), |(base, part)| (base, Some(part)));
    let value = &contact[base];
    match (value, part) {
        (Value::Object(address), Some(part)) => address.get(part).and_then(Value::as_str).map(|text| vec![text.to_string()]).unwrap_or_default(),
        (Value::Object(address), None) => {
            let joined = ADDRESS_PARTS.iter().filter_map(|part| address.get(*part).and_then(Value::as_str)).collect::<Vec<_>>().join(", ");
            vec![joined]
        }
        (Value::Array(values), _) => values.iter().filter_map(Value::as_str).map(str::to_string).collect(),
        (Value::String(text), None) => vec![text.clone()],
        (Value::Bool(flag), None) => vec![flag.to_string()],
        _ => Vec::new(),
    }
}

fn holds(contact: &Value, filter: &Filter) -> bool {
    let values: Vec<String> = values_of(contact, &filter.field).into_iter().map(|value| value.to_lowercase()).collect();
    let wanted = filter.value.as_str();
    match filter.op.as_str() {
        "is_empty" => values.is_empty(),
        "is_not_empty" => !values.is_empty(),
        "equals" => values.iter().any(|value| value == wanted),
        "not_equals" => !values.iter().any(|value| value == wanted),
        "contains" => values.iter().any(|value| value.contains(wanted)),
        "not_contains" => !values.iter().any(|value| value.contains(wanted)),
        "starts_with" => values.iter().any(|value| value.starts_with(wanted)),
        "ends_with" => values.iter().any(|value| value.ends_with(wanted)),
        "before" => values.iter().any(|value| value.as_str() < wanted),
        "after" => values.iter().any(|value| value.as_str() > wanted),
        _ => false,
    }
}

/// Orders contacts by a field, ignoring case; contacts without a value come last.
fn compare(a: &[String], b: &[String]) -> Ordering {
    match (a.first(), b.first()) {
        (Some(a), Some(b)) => a.to_lowercase().cmp(&b.to_lowercase()),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => Ordering::Equal,
    }
}

fn pick(contact: &Value, fields: &[String]) -> Value {
    let mut picked = Map::new();
    for field in fields {
        let (base, part) = field.split_once('.').map_or((field.as_str(), None), |(base, part)| (base, Some(part)));
        let value = match part {
            Some(part) => contact[base].get(part).cloned(),
            None => contact.get(base).cloned(),
        };
        if let Some(value) = value {
            picked.insert(field.clone(), value);
        }
    }
    Value::Object(picked)
}

/// The filters in a few words, for the line the user sees: ` where givenName equals "mark"`.
fn describe(filters: &[Filter], any: bool) -> String {
    if filters.is_empty() {
        return String::new();
    }
    let parts: Vec<String> = filters.iter().map(|filter| match filter.op.as_str() {
        "is_empty" => format!("{} is empty", filter.field),
        "is_not_empty" => format!("{} is filled in", filter.field),
        op => format!("{} {} “{}”", filter.field, op.replace('_', " "), filter.value),
    }).collect();
    format!(" where {}", parts.join(if any { " or " } else { " and " }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn contacts() -> Vec<Value> {
        vec![
            json!({ "id": "1", "name": "Mark Twain", "givenName": "Mark", "surname": "Twain", "company": "Mississippi Co", "emails": ["mark@example.com"], "businessAddress": { "city": "Hartford", "state": "CT" }, "favorite": true }),
            json!({ "id": "2", "name": "Markus Wolf", "givenName": "Markus", "company": "Mississippi Co", "favorite": false }),
            json!({ "id": "3", "name": "Ada Lovelace", "givenName": "Ada", "company": "Analytical Engines", "birthday": "1815-12-10", "favorite": false }),
        ]
    }

    #[test]
    fn counts_contacts_by_exact_first_name() {
        let (answer, line) = run_tool("query_contacts", &json!({ "filters": [{ "field": "givenName", "op": "equals", "value": "MARK" }] }), &contacts());
        assert_eq!(answer["matched"], 1);
        assert_eq!(answer["contacts"][0]["name"], "Mark Twain");
        assert!(line.contains("1 found"));
    }

    #[test]
    fn filters_on_address_parts_lists_and_dates() {
        let run = |input: Value| run_tool("query_contacts", &input, &contacts()).0["matched"].clone();
        assert_eq!(run(json!({ "filters": [{ "field": "businessAddress.city", "op": "equals", "value": "hartford" }] })), 1);
        assert_eq!(run(json!({ "filters": [{ "field": "emails", "op": "is_empty" }] })), 2);
        assert_eq!(run(json!({ "filters": [{ "field": "birthday", "op": "contains", "value": "-12-" }] })), 1);
        assert_eq!(run(json!({ "filters": [{ "field": "favorite", "op": "equals", "value": "true" }] })), 1);
        assert_eq!(run(json!({ "match": "any", "filters": [{ "field": "givenName", "op": "equals", "value": "ada" }, { "field": "givenName", "op": "equals", "value": "mark" }] })), 2);
    }

    #[test]
    fn groups_contacts_by_company() {
        let (answer, _) = run_tool("query_contacts", &json!({ "group_by": "company" }), &contacts());
        assert_eq!(answer["groups"][0], json!({ "value": "Mississippi Co", "count": 2 }));
        assert_eq!(answer["distinct_values"], 2);
    }

    #[test]
    fn reports_unknown_fields_to_the_agent() {
        let (answer, _) = run_tool("query_contacts", &json!({ "filters": [{ "field": "firstName", "op": "equals", "value": "x" }] }), &contacts());
        assert!(answer["error"].as_str().unwrap().contains("Unknown field firstName"));
    }

    #[test]
    fn reads_graph_contacts_into_records() {
        let graph = json!({ "id": "9", "displayName": " Ada ", "givenName": "Ada", "emailAddresses": [{ "address": "ada@x.com" }, { "address": "" }],
            "businessAddress": { "city": "London", "countryOrRegion": "UK", "street": "" }, "birthday": "1815-12-10T11:59:00Z",
            "extensions": [{ "favorite": true }], "businessPhones": [] });
        let record = record(&graph);
        assert_eq!(record["name"], "Ada");
        assert_eq!(record["emails"], json!(["ada@x.com"]));
        assert_eq!(record["businessAddress"], json!({ "city": "London", "country": "UK" }));
        assert_eq!(record["birthday"], "1815-12-10");
        assert_eq!(record["favorite"], true);
        assert!(record.get("businessPhones").is_none());
    }
}
