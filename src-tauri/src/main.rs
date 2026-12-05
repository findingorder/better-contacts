// Better Contacts desktop shell: starts the bundled Express server on a free loopback port, then shows it in a window.
use std::net::TcpListener;
use std::sync::Mutex;

use tauri::path::BaseDirectory;
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

struct Server(Mutex<Option<CommandChild>>);

/// Entra accepts any port on a localhost redirect URI for desktop apps, so the app never needs a fixed port.
fn free_port() -> std::io::Result<u16> {
    Ok(TcpListener::bind("127.0.0.1:0")?.local_addr()?.port())
}

fn open_window(app: &AppHandle, port: u16) -> tauri::Result<()> {
    let url = format!("http://localhost:{port}").parse().expect("valid loopback URL");
    WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
        .title("Better Contacts")
        .inner_size(1280.0, 820.0)
        .min_inner_size(720.0, 480.0)
        .build()?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let port = free_port()?;
            let data_dir = app.path().app_data_dir()?;
            let client_dir = app.path().resolve("client-dist", BaseDirectory::Resource)?;
            let (mut events, child) = app
                .shell()
                .sidecar("better-contacts-server")?
                .env("NODE_ENV", "production")
                .env("PORT", port.to_string())
                .env("BETTER_CONTACTS_DATA_DIR", data_dir)
                .env("BETTER_CONTACTS_CLIENT_DIR", client_dir)
                .spawn()?;
            app.manage(Server(Mutex::new(Some(child))));

            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let mut opened = false;
                while let Some(event) = events.recv().await {
                    match event {
                        CommandEvent::Stdout(line) => {
                            let text = String::from_utf8_lossy(&line);
                            print!("{text}");
                            if !opened && text.contains("listening on") {
                                opened = true;
                                if let Err(error) = open_window(&handle, port) {
                                    eprintln!("Could not open the Better Contacts window: {error}");
                                    handle.exit(1);
                                }
                            }
                        }
                        CommandEvent::Stderr(line) => eprint!("{}", String::from_utf8_lossy(&line)),
                        CommandEvent::Terminated(status) => {
                            eprintln!("The Better Contacts server stopped: {status:?}");
                            handle.exit(1);
                        }
                        _ => {}
                    }
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while starting Better Contacts")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                if let Some(child) = app.state::<Server>().0.lock().unwrap().take() {
                    let _ = child.kill();
                }
            }
        });
}
