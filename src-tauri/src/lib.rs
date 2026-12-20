//! The Better Contacts server: Microsoft sign-in and the contacts API. The desktop app (`main.rs`) runs it inside
//! its window process; the `web` binary runs it alone for testing in a browser.
pub mod auth;
mod card_reader;
mod card_scans;
mod contacts;
mod files;
pub mod graph;
pub mod llm;
pub mod server;
mod settings;
mod storage;
mod thumbnails;
