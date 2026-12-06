# Better Contacts

A Linux desktop app for browsing and editing the contacts in a Microsoft 365, Outlook.com, or Exchange account.

- `client/` is the React interface. The application shell comes from the private `@finding-order/standard-layout` package. Better Contacts supplies its activity items, contact/filter sidebars, controlled editor tabs, settings content, and status items without maintaining a second workbench implementation.
- `src-tauri/` is the [Tauri](https://tauri.app) desktop app, written in Rust. It runs a small HTTP server on the loopback interface (`src-tauri/src/server.rs`) that handles Microsoft sign-in (`/auth/*`), proxies Microsoft Graph (`/api/*`), and serves the built client. The window, which uses the system WebKitGTK engine, loads the app from that server.

## Setup

One-time setup on Ubuntu or Linux Mint:

```sh
sudo apt install build-essential curl file libwebkit2gtk-4.1-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
npm install
npm --prefix client install
```

## Development

```sh
npm run dev
```

This starts the Vite dev server on port 5173 and opens the app window on it, with hot module replacement. Vite proxies `/api` and `/auth` to the Rust server on port 3001. Tauri rebuilds and restarts the app when Rust files change.

When a sibling `../fo-standard-layout` checkout is present, development mode resolves the layout and browser-auth modules directly from that source tree. Changes to the shared component and its CSS then update through Vite HMR without reinstalling the Git dependency. Release builds use the Git-hosted package revision.

## Building

```sh
npm run build            # src-tauri/target/release/better-contacts
npm run dist:appimage    # src-tauri/target/release/bundle/appimage/Better Contacts_<version>_amd64.AppImage
```

Release builds embed the client and serve it from a free loopback port.

## Signing in

Users sign in with **Sign in with Microsoft**. Microsoft's own page asks for their email address, password, and any multi-factor verification, so Better Contacts never handles credentials and users never configure anything. **Settings → Account** shows who is signed in and offers **Use a different account** and **Sign out**.

The app uses the authorization code flow with PKCE. The refresh token is stored in an owner-only file, `~/.local/share/us.findingorder.BetterContacts/microsoft-sign-in.json`.

The app ships with its own Microsoft Entra client ID, set in `src-tauri/src/auth.rs`, and signs in through the `common` authority. That app registration must:

- set **Supported account types** to accounts in any organizational directory and personal Microsoft accounts.
- add a **Mobile and desktop applications** redirect URI on `localhost` with the path `/auth/callback`. Entra ignores the port on loopback redirect URIs, and the app sends `http://localhost:<port>/auth/callback`.
- turn on **Allow public client flows**, with no client secret.
- list the delegated Microsoft Graph permissions `Contacts.ReadWrite`, `Mail.Read`, and `User.ReadWrite`.

To use a different app registration, or to restrict sign-in to one tenant, set the `AZURE_CLIENT_ID` and `AZURE_TENANT_ID` environment variables before starting the app.

## App icon

The desktop icon is the same lucide `Contact` icon used for the window logo and favicon, drawn in blue (`src-tauri/icons/app-icon.svg`). To regenerate the icon files after changing the SVG, run `npx tauri icon src-tauri/icons/app-icon.svg`, then delete the generated `android/`, `ios/`, `Square*.png`, and `StoreLogo.png`.
