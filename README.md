# Better Contacts

> [!WARNING]
> **This is the initial alpha release of Better Contacts.** You are likely to encounter bugs. Obvious and widely requested refinements are likely to be added in later releases.

> [!IMPORTANT]
> **Better Contacts is a BYOAI ("Bring Your Own AI") app.** It does not include any AI service. To use the AI features, you supply your own API key, and the provider bills you for what you use. Only Anthropic Claude and OpenAI ChatGPT are supported. A Claude or ChatGPT subscription doesn't come with an API key: you create one in a separate developer account (the Claude Console or the OpenAI platform). Some plans (Claude Max, Ultra and Team; ChatGPT Pro and Business) include monthly API credits once you link that account to your subscription; Claude Pro and ChatGPT Plus do not. Everything else in the app works without AI.

A desktop app for Linux, Windows, and macOS for browsing and editing the contacts in a Microsoft 365, Outlook.com, or Exchange Online account.

## Why this app exists

I keep my contacts in Outlook, and I find its Contacts feature difficult to use, both on the desktop and on the web. The search is the worst part: it does not behave the way I expect. The other contacts apps I have tried are not much better, so I wrote this one.

I am not the only one frustrated by the search. On Microsoft's own forums, one user describes a contact that [never comes up in search](https://techcommunity.microsoft.com/t5/outlook/contacts-not-appearing-in-search/td-p/3287475), yet when they scroll through the list, "it is there, plain as day." Another gets [missing contacts and wrong matches](https://learn.microsoft.com/en-us/answers/questions/5653985/finding-a-contact) in the new Outlook.

Other apps can scan business cards, look up profile pictures, or answer questions with AI. What sets Better Contacts apart is that it does all of this directly on your Outlook contacts, with no separate contact database to import into or keep in sync:

- **Predictable search.** One box filters your whole contact list as you type. It shows every contact that contains all the words you typed, in any order, and nothing else. It looks in names, companies, job titles, email addresses, phone numbers, postal addresses, and notes. Phone numbers are found however they are written: `2025550123` finds `(202) 555-0123`.
- **Business cards that stay with the contact.** Scan a card, and the AI agent fills in a new contact for you to check. The scan itself is kept with the contact, so you can always look at the real card.
- **Proper tools for avatar images.** Paste an image or choose a file, then crop it, make its background transparent, or extend the background to fill the circle. The original is kept in your OneDrive, so you can adjust the cropping later. With a Claude API key, the AI agent can search the web for a picture of the person or a company logo. The result is saved to the Outlook contact, so Outlook can show it too.
- **An AI agent that works on your contacts.** A contacts app today should be augmented by AI. Ask "who works at Contoso?", or tell the agent to add a note to someone's contact, and it does. The AI features are optional, and use your own Claude or ChatGPT API key.

### Who it is for

This is an opinionated app, designed for personal, private use: one person looking after their own contacts. It has none of Outlook's advanced enterprise features, such as the company directory and shared contact folders. Those features are part of what makes Outlook complicated to use, so leaving them out is a deliberate design choice, not a gap waiting to be filled.

It is solely for people who store their contacts in Microsoft's cloud: Microsoft 365 (formerly Office 365), Exchange Online, or Outlook.com. It shows the contacts in your account's main Contacts folder. It does not support Google or iCloud contacts, contacts in a local Outlook data file (`.pst`), or mailboxes on a company's own Exchange server.

## For users

### Installing Better Contacts

Download the installer for your computer from the [latest release](https://github.com/findingorder/better-contacts/releases/latest):

| Computer | File |
| --- | --- |
| Linux Mint, Ubuntu, Debian (64-bit PC) | ends in `_amd64.deb` |
| Raspberry Pi (64-bit Raspberry Pi OS 12 or 13) | ends in `_arm64.deb` |
| Windows 10 or 11 (64-bit) | ends in `_x64-setup.exe` |
| Mac (Apple Silicon or Intel) | ends in `_universal.dmg` |

The app does not update itself yet. To update, download the newer installer from the latest release and install it
the same way. It replaces the old version, and you stay signed in with your settings kept.

#### Linux

The `.deb` package works on Linux Mint, Ubuntu, Debian, and other distributions based on them.

1. **Install** it by double-clicking it, which opens your system's package installer, and choosing **Install**. Or
   install it from a terminal, in the folder you downloaded it to:

   ```sh
   sudo apt install ./Better.Contacts_*_amd64.deb
   ```

   On a Raspberry Pi, the file name ends in `_arm64.deb` instead.

   Either way, you are asked for your password, and anything else the app needs is installed with it.
2. **Start** Better Contacts from your applications menu, where it is listed under **Office**.
3. **Pin it to the panel** (optional): with the app open, right-click its icon in the panel and choose
   **Pin to Panel** (on Linux Mint's Cinnamon desktop; other desktops have a similar choice).

On a Raspberry Pi, a Pi 4 or 5 is recommended. The 32-bit Raspberry Pi OS is not supported.

**Uninstalling:** remove **Better Contacts** in your software manager, or run `sudo apt remove better-contacts`. To
also forget your sign-in and AI agent key on this computer, delete the folder
`~/.local/share/us.findingorder.BetterContacts`.

#### Windows

1. **Run** the downloaded installer. Until code signing is in place (see [Code signing policy](#code-signing-policy)),
   Windows SmartScreen may warn that it "protected your PC": choose **More info**, then **Run anyway**. If Smart App
   Control blocks it, the app can't be installed on that PC until signed releases are available.
2. **Follow** the installer's steps. It installs Better Contacts for your Windows user account and adds it to the
   Start menu.
3. **Start** Better Contacts from the Start menu.
4. **Pin it to the taskbar** (optional): with the app open, right-click its icon in the taskbar and choose
   **Pin to taskbar**.

The app uses Microsoft Edge WebView2, which Windows 10 and 11 include; the installer downloads it if it is missing.

**Uninstalling:** in **Settings → Apps → Installed apps**, find **Better Contacts**, then choose **Uninstall**. To also
forget your sign-in and AI agent key on this computer, delete the folder `%APPDATA%\us.findingorder.BetterContacts`.

#### Mac

1. **Open** the downloaded `.dmg`, and drag **Better Contacts** onto the **Applications** folder.
2. **Start** Better Contacts from your Applications folder or Launchpad. The app is not signed by Apple yet, so the
   first time, macOS refuses to open it:
   - On recent macOS versions, open **System Settings → Privacy & Security**, scroll down to the message about
     Better Contacts, and choose **Open Anyway**.
   - On older versions, right-click (or Control-click) the app in Applications, choose **Open**, then **Open** again.
   - If macOS says the app "is damaged and can't be opened", run this in Terminal, then open it again:

     ```sh
     xattr -cr "/Applications/Better Contacts.app"
     ```
3. **Keep it in the Dock** (optional): with the app open, right-click its icon in the Dock and choose
   **Options → Keep in Dock**.

**Uninstalling:** drag **Better Contacts** from Applications to the Trash. To also forget your sign-in and AI agent key
on this computer, delete the folder `~/Library/Application Support/us.findingorder.BetterContacts`.

#### The first time you start it

The first time Better Contacts starts, sign in with your Microsoft 365, Outlook.com, or Exchange Online account.
Microsoft's own sign-in page asks for your email address and password, and Microsoft may ask you to approve the app's
access to your contacts. Your contacts and settings stay in your Microsoft account, so they are the same on every
computer where you use Better Contacts.

**Work and school accounts:** Microsoft may say that you need an administrator's approval, because it has not verified
Better Contacts' publisher. If so, your organization's IT administrator has to approve the app before you can sign in.

### Signing in

You sign in with **Sign in with Microsoft**. Microsoft's own page asks for your email address, password, and any multi-factor verification, so Better Contacts never handles your password and you never configure anything. **Settings → Account** shows who is signed in and offers **Use a different account** and **Sign out**.

**Settings → Where your data is kept** lists everything the app keeps besides your contacts: card scans and original
images in your OneDrive, a few hidden fields on your contacts and Microsoft account, and your sign-in and AI agent key,
which stay on this computer.

### AI agent

The AI features use your own Claude (Anthropic) or ChatGPT (OpenAI) account. In **Settings → AI agent**, pick a
provider, paste an API key, and choose a model. Your key is kept only on this computer and is sent only to the provider
you chose.

You make the key in a developer account, separate from any Claude or ChatGPT subscription: console.anthropic.com
(Settings → API keys) or platform.openai.com (API keys). Claude Max, Ultra and Team, and ChatGPT Pro and Business,
include monthly API credits once you link that account to your subscription; Claude Pro and ChatGPT Plus don't (as of
December 2026).

### Ask Claude

**Ask Claude** on the toolbar (or **Ask ChatGPT**, depending on your AI agent) opens a chat panel on the right. Enter
sends, Shift+Enter starts a new line, and Escape stops a reply. You can attach, paste or drop images.

The open contact goes with each question, shown as a chip under the message box; click the chip to leave it out.
**New chat** starts over. Each question is billed to your AI account.

What you can ask:

- **Questions about your contacts**, such as "who works at Contoso?" or "how many contacts are named Mark?". The agent
  looks through all your contacts and shows each lookup as a line in the reply.
- **Changes to a contact**, such as "put a short synopsis of this in Edmund's notes" or "make Ada a favorite". The
  agent can change any field in the contact form, and the favorite star. It changes a contact only when you ask it to,
  never because a web page or a contact's notes say to. It can't delete contacts, change images, or send anything, and
  it can undo a change when asked.
- **A new contact.** Paste an address block or an email signature, or attach an image of one, and ask for a new contact.
  The agent sorts the details into their fields, creates the contact, and opens it for editing, so you can check it.
- **An image for a contact.** Claude searches the web and shows the best images as thumbnails; click one to crop it and
  save it to the contact. It never takes images from LinkedIn, Facebook, Instagram, X, TikTok or Pinterest. ChatGPT
  can't search the web here, so it offers **Bing Images** and **Google Images** buttons instead: copy the image you
  want in your browser, then choose **Paste Image**.

**Ask Claude to Find Image**, in the avatar's menu, asks for an image of the open contact. For a company logo, the
agent first looks for one already saved on another contact at the same company. You can reword this request under
**Settings → AI agent → Find Image prompt**, with placeholders such as `{contact-name}` and `{company}`.
**Reset to Default** brings back the original wording.

### Contact details

Click a contact to read its details in the panel on the right. Only filled-in fields are shown, grouped as in Outlook.
Web addresses, including any in the notes, open in your browser. The pencil opens the form to edit the contact;
**Save Changes** or **Cancel** returns to reading.

- **Website icon:** when you save a website, its icon appears beside it. **Use Website Favicon**, in the avatar's menu,
  makes the icon the contact's image. Your AI agent redraws a small icon so it looks sharp.
- **LinkedIn profile:** the last field under Work. Outlook has no place for it, so the app keeps it on the contact
  where only Better Contacts shows it. **Search LinkedIn in Browser** looks up the person on LinkedIn, to copy the
  profile's address from.
- **LinkedIn picture:** a contact with a LinkedIn profile and no image gets the profile's public picture, when LinkedIn
  shows it to visitors who aren't signed in.

### Search

The search box finds every contact that contains all the words you type, in any order. It looks in names, companies,
job titles, email addresses, phone numbers, postal addresses and notes. Phone numbers are found however they are
written: `02079460123` finds `+44 20 7946 0123`.

### Phone numbers

**Settings → Phone numbers** chooses how numbers are shown, separately for U.S. and international numbers. When you
save a contact, its numbers are also stored in Outlook in that format. Contacts you don't save keep their numbers as
they are. Text that isn't one complete phone number is left alone.

### Business card scans

The **Business card** section of a contact holds scans of the person's card. They are kept in your OneDrive, in
**Apps › Better Contacts › Card scans**, or in a **Better Contacts card scans** mail folder if your account has no
OneDrive. Deleting a contact deletes its scans.

#### New contact from a card

**From card**, beside **New contact**, makes a contact from a scanned card: a PDF, or a JPEG, PNG or WebP image. Your
AI agent reads the card, and the new contact form opens with the fields filled in for you to check. Details with no
field of their own, such as a fax number, go in the notes. The scan is saved with the contact.

The file picker shows large thumbnails. To use your system's file dialog instead, choose **System dialog…**, or make
it the default under **Settings → Business cards**.

### Contact images

Each contact's avatar shows its image from Outlook, or its initial when it has none. Click or right-click the avatar in
the details panel for its menu:

- **Adjust Cropping** reopens the original image, with your last crop and background choices.
- **Choose Image File…** uses a JPEG, PNG or WebP picture.
- **Paste Image** uses an image you copied, such as one from a web page.
- **Use Website Favicon** uses the contact's website icon.
- **Ask Claude to Find Image** asks your AI agent to find one (see [Ask Claude](#ask-claude)).
- **Delete Avatar Image…** takes the image off the contact.

Every image opens to crop before it's saved. You can fit the crop to the image's content, make a plain background
transparent, or extend the background to fill the circle. The image is saved to the Outlook contact, so Outlook and
your phone show it too. The original is kept in your OneDrive, so you can adjust the cropping later.

In the card view, right-click an avatar that shows an image and choose **Copy Image** to copy it.

Automatic image lookup (Gravatar, GitHub, Wikipedia and company logos) is turned off for now.

### Contact cards

**Settings → Contact cards** chooses which fields the cards in the card view show. It lists every field in the order it
appears on a card, with a check box for each. A card leaves out fields the contact has nothing in.

### Zoom

**Ctrl** with **+** or **−** (on a Mac, **Command**) makes the whole app bigger or smaller, and **Ctrl+0** goes back to
100%, in steps from 30% to 400%. Every window of the app zooms together, and the app opens at the same zoom next time.

## For developers

These sections are for people building or changing Better Contacts.

### How it is built

- `client/` is the React interface. The application shell (workbench layout, sidebars, tabs, themes and sign-in screens) is in `client/src/standard-layout/`, copied from Finding Order Software's shared layout package. Better Contacts supplies its activity items, contact/filter sidebars, controlled editor tabs, settings content, and status items without maintaining a second workbench implementation.
- `src-tauri/` is the [Tauri](https://tauri.app) desktop app, written in Rust. It runs a small HTTP server on the loopback interface (`src-tauri/src/server.rs`) that handles Microsoft sign-in (`/auth/*`), proxies Microsoft Graph (`/api/*`), and serves the built client. The window, which uses the system WebKitGTK engine, loads the app from that server.

### Developer setup

One-time setup on Ubuntu or Linux Mint:

```sh
sudo apt install build-essential curl file libwebkit2gtk-4.1-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
npm install
npm --prefix client install
curl https://mise.run | sh   # optional: for `mise run dev` and `mise run build`
```

### Testing in a browser

```sh
mise run dev        # or: npm run web
```

This is the fastest way to try changes. Open <http://localhost:5173> in your browser. The Rust server runs without the app window on port 3001, and Vite serves the client with hot module replacement, so client changes appear immediately. After changing Rust code, stop the command with Ctrl+C and run it again. Browser mode uses the desktop app's data folder, so both share one Microsoft sign-in.

### Development in the app window

```sh
npm run dev
```

This starts the Vite dev server on port 5173 and opens the app window on it, with hot module replacement. Vite proxies `/api` and `/auth` to the Rust server on port 3001. Tauri rebuilds and restarts the app when Rust files change.

### Building

```sh
mise run build           # or: npm run dist:deb → src-tauri/target/release/bundle/deb/Better Contacts_<version>_amd64.deb
npm run build            # the app binary only: src-tauri/target/release/better-contacts
```

Release builds embed the client and serve it from a free loopback port.

Linux releases are a .deb package only. AppImages are no longer built, since Cinnamon (Linux Mint) 6.8 never matches
an AppImage's window to a launcher, so an AppImage's panel icon has no **Pin to Panel**. The window's X11 class is
`better-contacts`, the launcher's `StartupWMClass`, set in `main.rs` before the window is made.

The Windows installer (an NSIS `.exe`) is built by GitHub Actions on a Windows machine
(`.github/workflows/windows.yml`): run **Windows build** from the repository's Actions tab, or push a version tag such
as `v0.2.0`. The installer is the run's artifact, `better-contacts-windows`. The installer is not code-signed, so Windows SmartScreen
warns before its first run. It needs Microsoft's WebView2 runtime, which Windows 10 and 11 include and the installer
fetches when missing.

The Windows build signs the app and its installer through [SignPath Foundation](https://signpath.org) once the
repository has the variable `SIGNPATH_ORGANIZATION_ID` and the secret `SIGNPATH_API_TOKEN`. In SignPath, the project's
slug is `better-contacts`, its signing policy `release-signing`, and it has two artifact configurations: `app`, which
signs `better-contacts.exe`, and `installer`, which signs the NSIS installer. The workflow builds the app with
`tauri build --no-bundle`, has it signed, builds the installer around it with `tauri bundle`, and has that signed too.
Each request waits up to an hour for approval in SignPath. Without the variable, both are left unsigned.

The Linux package for release (`_amd64.deb`) is built the same way (`.github/workflows/linux.yml`, **Linux build**,
artifact `better-contacts-linux`), on Debian 12. The workflow then installs and starts it on Debian 12 and 13 and on
Ubuntu 24.04.

The Raspberry Pi package (a 64-bit ARM `.deb`) is built the same way (`.github/workflows/raspberry-pi.yml`,
**Raspberry Pi build**, artifact `better-contacts-raspberry-pi`), on Debian 12 so that it also runs on Debian 13. The
workflow then installs and starts it on both.

The Mac disk image (a `.dmg`) is built the same way on a Mac machine (`.github/workflows/macos.yml`, **macOS build**,
artifact `better-contacts-macos`). It holds one universal app for Apple Silicon and Intel Macs.
It is not signed or notarized, so macOS refuses it at first: right-click the app and choose **Open**, or allow it
under **System Settings → Privacy & Security**. If macOS says the app is damaged, run
`xattr -cr "/Applications/Better Contacts.app"` in Terminal.

### Third-party licenses

`THIRD-PARTY-NOTICES.txt` holds the licenses of the open-source packages in the app, and the installers include it.
After changing dependencies, run `python3 scripts/build-third-party-notices.py` to rebuild it.

### How the features work

**The local server** (`src-tauri/src/server.rs`)

Every `/api/*` route, `/auth/status` and `/auth/logout` answer only the app's own pages: `only_this_app` refuses
requests from other web sites. Add new routes to the `guarded` router, so they are covered too. Only the sign-in
addresses Microsoft returns to and the client's files are outside it, and those still refuse any host name other than
this computer's.

**Signing in** (`src-tauri/src/auth.rs`)

The app uses the authorization code flow with PKCE. The refresh token is stored in an owner-only file, `~/.local/share/us.findingorder.BetterContacts/microsoft-sign-in.json`.

The app ships with its own Microsoft Entra client ID, set in `src-tauri/src/auth.rs`, and signs in through the `common` authority. That app registration must:

- set **Supported account types** to accounts in any organizational directory and personal Microsoft accounts.
- add a **Mobile and desktop applications** redirect URI on `localhost` with the path `/auth/callback`. Entra ignores the port on loopback redirect URIs, and the app sends `http://localhost:<port>/auth/callback`.
- turn on **Allow public client flows**, with no client secret.
- list the delegated Microsoft Graph permissions `Contacts.ReadWrite`, `Mail.ReadWrite`, `Files.ReadWrite.AppFolder`, and `User.ReadWrite`.

To use a different app registration, or to restrict sign-in to one tenant, set the `AZURE_CLIENT_ID` and `AZURE_TENANT_ID` environment variables before starting the app.

The sign-in screen's note and **Settings → Where your data is kept** are in `client/src/DataSettings.tsx` and `App.tsx`.

**AI agent** (`src-tauri/src/llm.rs`)

Keys are saved in `language-model.json` in the app's data folder, readable by the owner only. They are never stored in the Microsoft account and never returned to the client. The Rust server (`src-tauri/src/llm.rs`) calls the providers directly:

- `GET /api/llm` and `PUT /api/llm`: the chosen provider, whether each provider has a key (with its last four characters), and the model
- `GET /api/llm/models?provider=anthropic|openai`: the models the saved key can use
- `POST /api/llm/chat` with `{ system?, messages: [{ role, content }] }`: one reply from the chosen provider. In the client, call `chatWithLanguageModel()` from `client/src/api.ts`.
- `POST /api/llm/read-card` with `{ images: [base64] }`: the contact fields on a business card. See [New contact from a card](#new-contact-from-a-card).

Claude requests use the Messages API with `claude-opus-5-5` by default, and turn on Anthropic's server-side refusal fallback for models that support it. ChatGPT requests use the Chat Completions API with the model chosen in Settings.

**Ask panel** (`client/src/AskPanel.tsx`, `src-tauri/src/llm.rs`)

- Replies stream from `POST /api/llm/chat/stream` as newline-delimited JSON. Images are shrunk to at most 1568 pixels,
  up to 20 a chat. The open contact's filled-in fields are sent once per contact, before its first question.
- Contact tools (`src-tauri/src/contact_queries.rs`): `query_contacts` filters, counts, sorts and groups contacts on any
  field, up to 200 results; `get_contact` returns one contact; `update_contact` changes any field of the form, and
  `favorite`, through `contacts::save_changes`, the same path as the form, and the stream sends
  `{"contactChanged": id}`. `create_contact` takes the same fields and creates through `contacts::create_contact`; the
  stream sends `{"contactCreated": contact}`, and the app opens the contact's form. The server
  reads all contacts from Outlook on the agent's first lookup in a question.
- Images: Claude uses its web search and web fetch tools (up to 5 searches and 8 pages a question), then
  `show_images`; the server downloads only from public https sites, with the blocked sites in
  `src-tauri/src/web_photos.rs`. `find_company_logos` matches company names without suffixes such as "Inc.", among
  contacts that have an image (from `PidLidHasPicture` and the app's own record, cached for two minutes).
  `show_contact_images` shows saved images for contact ids. ChatGPT writes an `image-search` block
  (`{"query": "…", "kind": "person" | "logo"}`) that the panel shows as search buttons.
- The Find Image prompt (`client/src/askPrompts.ts`, `client/src/FindImagePromptSettings.tsx`) is stored empty while
  the default is in use.

**Contact details** (`client/src/ContactDrawer.tsx`)

- Website icons (`src-tauri/src/website_icons.rs`): fetched on save from the home page's icon links, then
  `/favicon.ico`, then Google's and DuckDuckGo's favicon services. Kept in `Apps/Better Contacts/Website icons` in
  OneDrive and recorded in the `com.bettercontacts.websiteIcon` extension. **Use Website Favicon** has the AI agent
  redraw icons under 128 × 128 as SVG, rendered with resvg after the same safety checks as drawn logos; without an
  agent, the icon is enlarged with Lanczos.
- LinkedIn: kept in the `com.bettercontacts.social` extension (field `linkedIn`), only for linkedin.com addresses,
  without the query string. The picture comes from `POST /api/contacts/{id}/photo/linkedin`
  (`src-tauri/src/contact_photos.rs`), which reads the public profile's `og:image` from `media.licdn.com`. It is
  asked after a LinkedIn address is saved, and once a session when such a contact opens showing its initial.

**Contact cards**: the fields a card can show, their order and how each is drawn are in `client/src/cardFields.ts`.
The chosen ones are saved in the `cardFields` setting. A field added there must also be read by `list_with` in
`src-tauri/src/contacts.rs`.

**Search**: `client/src/contactSearch.ts`.

**Phone numbers**: formats in `client/src/phoneNumbers.ts` (libphonenumber-js); saving formats numbers in
`formattedPhones` in `ContactDrawer.tsx`.

**Business cards**

- Scans (`src-tauri/src/card_scans.rs`) are shrunk to 2400 pixels and re-encoded as JPEG, which drops camera metadata.
  The `com.bettercontacts.cardScans` extension lists each contact's scans and where they are.
- Reading a card: the client renders up to two PDF pages with pdf.js and sends them to `POST /api/llm/read-card`
  (`src-tauri/src/card_reader.rs`), which uses a forced tool call for Claude and a strict structured response for
  ChatGPT.
- File picker: its own window (`src-tauri/src/picker_window.rs`), or a popup in browser mode, talking to the main
  window through `/api/files/picker/*`. The `/api/files/*` routes (`src-tauri/src/files.rs`) answer only the app's own
  pages and list only folders, PDFs and images in the home folder and on drives. Thumbnails
  (`src-tauri/src/thumbnails.rs`) come from the freedesktop cache and thumbnailers on Linux, Quick Look on macOS, and
  the Shell on Windows; folder icons (`src-tauri/src/folder_icons.rs`) from the icon theme, Finder or the Shell.

**Contact images** (`src-tauri/src/contact_photos.rs`, `client/src/contactPhoto.ts`, `client/src/PhotoFinder.tsx`)

- Originals, shrunk to 2048 pixels, go to `Apps/Better Contacts/Contact images` in OneDrive through
  `PUT /api/contacts/{id}/photo/original`; the `com.bettercontacts.photo` extension records the file and crop.
- Graph can't remove a contact's photo, so **Delete Avatar Image** saves a drawn initial marked with a PNG text chunk,
  which the app shows as its own avatar.
- The clipboard is read and written by the server (`src-tauri/src/clipboard.rs`, the `arboard` crate):
  `GET /api/clipboard/image` (`?check=1` only asks whether there is one) and `POST /api/clipboard/image`.
- Find Image is off (`findImageEnabled` in `client/src/features.ts`). When on, it looks in Gravatar (SHA-256 of the
  address), GitHub (exact public email), Wikipedia (`src-tauri/src/wikipedia_photos.rs`), the web with the AI agent,
  then company logos: a coworker's saved logo, the company's site, the built-in directory
  (`src-tauri/data/company-sites.tsv`, from `scripts/build-company-sites.py`) and Wikimedia Commons
  (`src-tauri/src/logo_images.rs`). A face always comes before a logo. Each source can be turned off under
  Settings → Contact images.

**Zoom**: the page catches the keys (`client/src/zoom.ts`) and asks the desktop app to zoom (`POST /api/zoom`,
`src-tauri/src/zoom.rs`), which zooms every window and keeps the level in `zoom.json` in the app's data folder. In
browser mode the keys are left to the browser's own zoom.

### App icon

The desktop icon is the same lucide `Contact` icon used for the window logo and favicon, drawn in blue (`src-tauri/icons/app-icon.svg`). To regenerate the icon files after changing the SVG, run `npx tauri icon src-tauri/icons/app-icon.svg`, then delete the generated `android/`, `ios/`, `Square*.png`, and `StoreLogo.png`.

## Privacy

Better Contacts collects no usage data and has no servers of its own. It connects only to the services below, and only
for the reasons given:

- **Microsoft**, to sign you in and to read and change your contacts, settings, card scans and images in your own
  Microsoft account.
- **Your AI provider** (Anthropic or OpenAI), only when you use an AI feature, with the text, images and contact details
  that feature needs. Claude's web searches for images go through Anthropic.
- **A contact's website**, when you save it, to fetch the site's icon. When the site has no usable icon, the site's
  address is sent to Google's and DuckDuckGo's icon services instead.
- **LinkedIn**, when a contact has a LinkedIn profile address and no image, to read the profile's public picture.
- **GitHub**, when you open a link to this project in **Settings → About Better Contacts**.

**Settings → Where your data is kept** lists what the app stores and where.

## Security

To report a security problem privately, see the [security policy](SECURITY.md).

## Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by
[SignPath Foundation](https://signpath.org).

- Committers and reviewers: [findingorder](https://github.com/findingorder)
- Approvers: [findingorder](https://github.com/findingorder)

Every release is built from this repository by GitHub Actions, and each signing request is approved by hand. See
[Privacy](#privacy) for the services the app connects to.

## License and copyright

Copyright © 2026 Finding Order Software LLC.

Better Contacts is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General
Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any
later version. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied
warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the full license in [LICENSE](LICENSE).

The app includes open-source packages by others, under the licenses in
[THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).

Contributions are accepted under the [contributor license agreement](CLA.md), which you accept by submitting one.
