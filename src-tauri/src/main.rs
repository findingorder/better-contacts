// Better Contacts desktop app: serves the contacts API and client from a loopback HTTP server inside this process
// and shows it in a WebKitGTK window.
// Release builds on Windows are window programs, so Windows opens no console window beside the app. Debug builds
// keep the console, for the server's messages.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::sync::Arc;

use better_contacts::{auth, graph, llm, server, system_theme, zoom};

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
            let data_dir = app.path().app_data_dir()?;
            let auth = Arc::new(auth::Auth::new(data_dir.clone(), port, http.clone()));
            // The size the user last zoomed the app to (Ctrl or Command with plus and minus).
            let zoom_level = zoom::saved(&data_dir);
            let llm = Arc::new(llm::Llm::new(data_dir, http.clone()));
            let state =
                server::AppState { app: Some(app.handle().clone()), graph: graph::Graph::new(http, auth.clone()), auth, llm };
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
            // Opened in the system's light or dark mode, so it is not white while the page loads.
            let (theme, background) = system_theme::startup_look();
            // GTK names a window's X11 class after the program, capitalized: "Better-contacts". Launchers say
            // StartupWMClass=better-contacts, and Cinnamon's panel matches the two exactly to offer Pin to Panel. GTK
            // sets its own as it starts (and the call panics before then: 0.1.1 crashed at launch), so this is set
            // here, after GTK has started and before the window is made.
            #[cfg(target_os = "linux")]
            gdk::set_program_class("better-contacts");
            WebviewWindowBuilder::new(app, "main", url)
                .title("Better Contacts")
                .theme(Some(theme))
                .background_color(background)
                .inner_size(1280.0, 820.0)
                .min_inner_size(720.0, 480.0)
                .build()?
                .set_zoom(zoom_level)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while starting Better Contacts");
}
