//! The Better Contacts server: Microsoft sign-in and the contacts API. The desktop app (`main.rs`) runs it inside
//! its window process; the `web` binary runs it alone for testing in a browser.
pub mod auth;
mod card_reader;
mod card_scans;
mod clipboard;
mod company_logos;
mod contact_photos;
mod contacts;
mod contact_queries;
mod website_icons;
mod logo_images;
mod web_photos;
mod wikipedia_photos;
mod files;
mod folder_icons;
pub mod graph;
pub mod llm;
pub mod server;
mod picker_window;
mod settings;
mod storage;
pub mod system_theme;
mod thumbnails;
pub mod zoom;
