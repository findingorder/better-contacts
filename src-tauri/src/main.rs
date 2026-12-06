// Better Contacts desktop app: serves the contacts API and client from a loopback HTTP server inside this process
// and shows it in a WebKitGTK window.
mod auth;
mod contacts;
mod graph;
mod server;
mod settings;

use std::sync::Arc;

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

/// In development the Vite dev server (devUrl) proxies `/api` and `/auth` here; see client/vite.config.ts.
#[cfg(dev)]
const SERVER_PORT: u16 = 3001;
/// Packaged builds take any free port: Entra accepts any port on a localhost redirect URI for desktop apps.
#[cfg(not(dev))]
const SERVER_PORT: u16 = 0;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .setup(|app| {
            let listener = std::net::TcpListener::bind(("127.0.0.1", SERVER_PORT))?;
            listener.set_nonblocking(true)?;
            let port = listener.local_addr()?.port();

            let http = reqwest::Client::builder().user_agent("BetterContacts").build()?;
            let auth = Arc::new(auth::Auth::new(app.path().app_data_dir()?, port, http.clone()));
            let state = server::AppState { app: app.handle().clone(), graph: graph::Graph::new(http, auth.clone()), auth };
            tauri::async_runtime::spawn(async move {
                let result = match tokio::net::TcpListener::from_std(listener) {
                    Ok(listener) => server::serve(listener, state).await,
                    Err(error) => Err(error),
                };
                if let Err(error) = result {
                    eprintln!("The Better Contacts server stopped: {error}");
                    std::process::exit(1);
                }
            });

            let url = if cfg!(dev) {
                WebviewUrl::App("index.html".into())
            } else {
                WebviewUrl::External(format!("http://localhost:{port}").parse()?)
            };
            WebviewWindowBuilder::new(app, "main", url)
                .title("Better Contacts")
                .inner_size(1280.0, 820.0)
                .min_inner_size(720.0, 480.0)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while starting Better Contacts");
}
