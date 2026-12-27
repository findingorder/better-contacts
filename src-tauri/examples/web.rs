//! Runs the Better Contacts server without the desktop window, for testing in a browser with `npm run web`. An
//! example rather than a binary, so that packages (AppImage, .deb, Windows installer) leave it out.
//! The Vite dev server on http://localhost:5173 serves the client and proxies `/api` and `/auth` here. It uses the
//! desktop app's data folder, so both share one Microsoft sign-in.

use std::path::PathBuf;
use std::sync::Arc;

use better_contacts::{auth::Auth, graph::Graph, llm::Llm, server};

fn data_dir() -> PathBuf {
    let data_home = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/share")))
        .expect("HOME is set");
    data_home.join("us.findingorder.BetterContacts")
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let port: u16 = std::env::var("PORT").ok().and_then(|port| port.parse().ok()).unwrap_or(3001);
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    let http = reqwest::Client::builder().user_agent("BetterContacts").build()?;
    let auth = Arc::new(Auth::new(data_dir(), port, http.clone()));
    let llm = Arc::new(Llm::new(data_dir(), http.clone()));
    let state = server::AppState { app: None, graph: Graph::new(http, auth.clone()), auth, llm };
    println!("Better Contacts server on http://localhost:{port}. Open http://localhost:5173 in a browser.");
    server::serve(listener, state).await?;
    Ok(())
}
