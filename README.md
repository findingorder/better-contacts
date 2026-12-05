# Better Contacts

The React client and Express API remain separate source modules, but run as one application process.

The application shell is provided by the private `@finding-order/standard-layout` package. Better Contacts supplies its activity items, contact/filter sidebars, controlled editor tabs, settings content, and status items without maintaining a second workbench implementation.

## Development

Install dependencies in `client/` and `server/`, then run from the repository root:

```sh
npm run dev
```

Open <http://localhost:3000>. Express hosts Vite in middleware mode, including hot module replacement.

When a sibling `../fo-standard-layout` checkout is present, development mode resolves the layout and browser-auth modules directly from that source tree. Changes to the shared component and its CSS then update through Vite HMR without reinstalling the Git dependency or restarting Better Contacts. Production builds continue to use the Git-hosted package revision.

## Signing in

Users sign in with **Sign in with Microsoft**. Microsoft's own page asks for their email address, password, and any multi-factor verification, so Better Contacts never handles credentials and users never configure an app registration, directory ID, or redirect URI. **Settings → Account** shows who is signed in and offers **Use a different account** and **Sign out**. Only the sign-in token cache is stored locally, in `server/data/` or `BETTER_CONTACTS_DATA_DIR`. Packaged AppImage and Flatpak builds should set that variable to a writable folder such as `$XDG_DATA_HOME/better-contacts`.

The app ships with its own Microsoft Entra client ID, set in `server/src/config.ts`, and signs in through the `common` authority. That app registration must:

- set **Supported account types** to accounts in any organizational directory and personal Microsoft accounts.
- add `http://localhost` as a **Mobile and desktop applications** redirect URI. Entra accepts any loopback port for it, and the app sends `http://localhost:<PORT>/auth/callback`.
- turn on **Allow public client flows**, with no client secret.
- list the delegated Microsoft Graph permissions `Contacts.ReadWrite`, `Mail.Read`, and `User.ReadWrite`.

Developers can set `AZURE_CLIENT_ID` and `AZURE_TENANT_ID` in `server/.env` to override these values. See `server/.env.example`.

## Production

Build both modules and launch the combined server from the repository root:

```sh
npm run build
npm start
```

The production server exposes the API and serves the compiled client from the same process and origin.

## Desktop app

The Linux desktop build is a [Tauri](https://tauri.app) shell around the same server. `scripts/build-server-sidecar.mjs` bundles the Express server into a single Node executable (a *sidecar*). The Tauri app starts the sidecar on a free loopback port and shows it in a window that uses the system WebKitGTK engine. The sign-in token cache goes in the app's data folder, `~/.local/share/us.findingorder.BetterContacts/`.

One-time setup on Ubuntu or Linux Mint:

```sh
sudo apt install build-essential curl file libwebkit2gtk-4.1-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

Build and run:

```sh
npm install
npm run desktop          # build and launch without packaging
npm run dist:appimage    # writes src-tauri/target/release/bundle/appimage/*.AppImage
```
