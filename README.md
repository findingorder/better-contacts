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

## Installing Better Contacts

Download the installer for your computer from the [latest release](https://github.com/findingorder/better-contacts/releases/latest):

| Computer | File |
| --- | --- |
| Linux Mint, Ubuntu, Debian (64-bit PC) | ends in `_amd64.deb` |
| Windows 10 or 11 (64-bit) | ends in `_x64-setup.exe` |
| Mac (Apple Silicon or Intel) | ends in `_universal.dmg` |

The app does not update itself yet. To update, download the newer installer from the latest release and install it
the same way. It replaces the old version, and you stay signed in with your settings kept.

### Linux

The `.deb` package works on Linux Mint, Ubuntu, Debian, and other distributions based on them.

1. **Install** it by double-clicking it, which opens your system's package installer, and choosing **Install**. Or
   install it from a terminal, in the folder you downloaded it to:

   ```sh
   sudo apt install ./Better.Contacts_*_amd64.deb
   ```

   Either way, you are asked for your password, and anything else the app needs is installed with it.
2. **Start** Better Contacts from your applications menu, where it is listed under **Office**.
3. **Pin it to the panel** (optional): with the app open, right-click its icon in the panel and choose
   **Pin to Panel** (on Linux Mint's Cinnamon desktop; other desktops have a similar choice).

**Uninstalling:** remove **Better Contacts** in your software manager, or run `sudo apt remove better-contacts`. To
also forget your sign-in and AI agent key on this computer, delete the folder
`~/.local/share/us.findingorder.BetterContacts`.

### Windows

1. **Run** the downloaded installer. It is not code-signed yet, so Windows SmartScreen may warn that it "protected your
   PC": choose **More info**, then **Run anyway**.
2. **Follow** the installer's steps. It installs Better Contacts for your Windows user account and adds it to the
   Start menu.
3. **Start** Better Contacts from the Start menu.
4. **Pin it to the taskbar** (optional): with the app open, right-click its icon in the taskbar and choose
   **Pin to taskbar**.

The app uses Microsoft Edge WebView2, which Windows 10 and 11 include; the installer downloads it if it is missing.

**Uninstalling:** in **Settings → Apps → Installed apps**, find **Better Contacts**, then choose **Uninstall**. To also
forget your sign-in and AI agent key on this computer, delete the folder `%APPDATA%\us.findingorder.BetterContacts`.

### Mac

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

### The first time you start it

The first time Better Contacts starts, sign in with your Microsoft 365, Outlook.com, or Exchange Online account.
Microsoft's own sign-in page asks for your email address and password, and Microsoft may ask you to approve the app's
access to your contacts. Your contacts and settings stay in your Microsoft account, so they are the same on every
computer where you use Better Contacts.

## Signing in

Users sign in with **Sign in with Microsoft**. Microsoft's own page asks for their email address, password, and any multi-factor verification, so Better Contacts never handles credentials and users never configure anything. **Settings → Account** shows who is signed in and offers **Use a different account** and **Sign out**.

The sign-in screen says that the app keeps card scans and original images in the user's OneDrive. **Settings → Where
your data is kept** (`client/src/DataSettings.tsx`) lists everything the app keeps outside the contacts' own fields: the
OneDrive app folder, the mailbox folder for accounts without OneDrive, the open extensions on contacts and on the
account, and the sign-in and API key kept only on the computer.

The app uses the authorization code flow with PKCE. The refresh token is stored in an owner-only file, `~/.local/share/us.findingorder.BetterContacts/microsoft-sign-in.json`.

The app ships with its own Microsoft Entra client ID, set in `src-tauri/src/auth.rs`, and signs in through the `common` authority. That app registration must:

- set **Supported account types** to accounts in any organizational directory and personal Microsoft accounts.
- add a **Mobile and desktop applications** redirect URI on `localhost` with the path `/auth/callback`. Entra ignores the port on loopback redirect URIs, and the app sends `http://localhost:<port>/auth/callback`.
- turn on **Allow public client flows**, with no client secret.
- list the delegated Microsoft Graph permissions `Contacts.ReadWrite`, `Mail.ReadWrite`, `Files.ReadWrite.AppFolder`, and `User.ReadWrite`.

To use a different app registration, or to restrict sign-in to one tenant, set the `AZURE_CLIENT_ID` and `AZURE_TENANT_ID` environment variables before starting the app.

## AI agent

Features that need a large language model use the user's own Claude (Anthropic) or ChatGPT (OpenAI) account. In **Settings → AI agent** the user picks a provider, pastes an API key, and chooses a model. Both providers require an API key for third-party apps, made in a developer account separate from any Claude or ChatGPT subscription. Claude Max, Ultra and Team, and ChatGPT Pro and Business, include monthly API credits for a developer account linked to the subscription; Claude Pro and ChatGPT Plus include none (as of December 2026). Keys come from console.anthropic.com (Settings → API keys) or platform.openai.com (API keys).

Keys are saved in `language-model.json` in the app's data folder, readable by the owner only. They are never stored in the Microsoft account and never returned to the client. The Rust server (`src-tauri/src/llm.rs`) calls the providers directly:

- `GET /api/llm` and `PUT /api/llm`: the chosen provider, whether each provider has a key (with its last four characters), and the model
- `GET /api/llm/models?provider=anthropic|openai`: the models the saved key can use
- `POST /api/llm/chat` with `{ system?, messages: [{ role, content }] }`: one reply from the chosen provider. In the client, call `chatWithLanguageModel()` from `client/src/api.ts`.
- `POST /api/llm/read-card` with `{ images: [base64] }`: the contact fields on a business card. See [New contact from a card](#new-contact-from-a-card).

Claude requests use the Messages API with `claude-opus-5-5` by default, and turn on Anthropic's server-side refusal fallback for models that support it. ChatGPT requests use the Chat Completions API with the model the user picks.

## Ask Claude

**Ask Claude** (or **Ask ChatGPT**, after the AI agent chosen in Settings → AI agent) on the toolbar, beside the gear,
opens a chat panel on the right of the window. The contact details panel moves to its left and stays open. The chat
works like Claude in VS Code: replies appear as they are written, in Markdown, with a copy button on each reply and
code block; Enter sends, Shift+Enter starts a new line, and Escape or the stop button stops a reply. Images can be
attached with the image button, pasted, or dropped on the panel (up to 20 a chat, shrunk to at most 1568 pixels).

The contact open in the app goes with each question, shown as a chip under the message box that turns it off. Its
details (only the fields filled in, notes included) are sent once per contact, ahead of the first question asked with
it, so the conversation records which contact each question was about. The chat is kept while the panel is closed;
**New chat** starts over, and so does opening the panel with a contact open that the chat so far is not about. Replies stream from `POST /api/llm/chat/stream` (`src-tauri/src/llm.rs`) as
newline-delimited JSON. Each question is billed to the user's AI account.

The AI agent can look through all of the user's contacts, to answer questions such as "how many contacts are named
Mark?" or "who works at Contoso?". It has two tools, defined in `src-tauri/src/contact_queries.rs`: `query_contacts`
filters contacts on any field (address parts, emails, phones, categories, birthday, notes, favorite, and so on),
counts them, sorts them, lists the fields it asks for, or groups them by a field with a count for each value; and
`get_contact` gives one contact's every detail. The server reads every contact from Outlook the first time the agent
asks in a question, runs each tool call, and sends back only the results, up to 200 contacts per answer. Each lookup
shows in the reply as a line such as "Searched contacts where givenName equals “mark”: 7 found". The contact details
that a lookup returns go to the AI provider chosen in Settings, like the rest of the chat.

Asked to change a contact ("put a short synopsis of this in Edmund's notes"), the agent does it with `update_contact`:
it gives the contact's id and the fields to change, by the names the other tools use (`notes`, `company`, `emails`,
`homeAddress`, `birthday`, `linkedIn`, and so on). The server turns them into the contact form's changes and saves them
through the same checks and code as the form (`contacts::save_changes`). It cannot delete contacts, change favorites
or images, or send anything. The reply shows a line such as "Updated Edmund Smith: notes", the page shows the contact
as changed (the server sends `{"contactChanged": id}` in the reply's stream), and the agent is given the fields'
earlier values, so it can undo a change when asked. Its instructions tell it to change contacts only when the user's
own message asks, never because a web page, a tool result or a contact's notes say to.

Asked for an image of a person or company, Claude finds it itself: it searches the web with Claude's web search and
web fetch tools (up to 5 searches and 8 pages a question, billed to the user's Claude account), then calls the app's
`show_images` tool with the addresses of the best images. The server downloads them, from public https sites only and
never LinkedIn, Facebook, Instagram, X, TikTok or Pinterest (the checks in `src-tauri/src/web_photos.rs`), and the
panel shows them as numbered thumbnails in the reply, each with the site it came from. Clicking one opens it in the
same cropping panel as Paste Image, to crop and save to the open contact. The images also go back to Claude, so it can
say which look like the right person. Each search and page opened shows in the reply as a line.

The avatar menu's **Ask Claude to Find Image** (after the agent's name) opens the panel and asks, with the open
contact, the prompt from **Settings → AI agent → Find Image prompt** (`client/src/FindImagePromptSettings.tsx`). Users
can reword it there, using the placeholders `{contact-name}` (the name, or the company's when there is none),
`{first-name}`, `{last-name}`, `{company}` and `{job-title}`; **Reset to Default** brings back the default. The setting
is stored empty while the default is in use, so a better default in a later version reaches those users. The default:
"Please find a suitable avatar image for {name}. If you can't find a picture of the person, find a picture of
the company logo. If you are using the company logo, before you look anywhere else, look in this contacts database to
see if there are other contacts with the same (or similar) company names, and offer those images." For the logo the agent
first calls `find_company_logos`, which does the search in one step on the server: it matches company names leaving
out words such as "Inc." and "Ltd." (the same name, one inside the other, or the same distinctive first word), looks
only at contacts that have an image, and loads their images at the same time. Which contacts have one comes with the
contact list itself, from Outlook's picture flag (`PidLidHasPicture`) and the record of images saved in this app, so
no request is made per contact; the list is kept for two minutes, and cleared by changes made in the app. The agent
also has `show_contact_images`: given contact ids from `query_contacts`, the server loads the images saved on those
contacts (leaving out the placeholder initial) and the panel shows them as thumbnails captioned with each contact's
name, to click and use as with images from the web. It works with ChatGPT too, which is sent only the text of the
answer.

ChatGPT cannot search the web here, so it (or Claude, when searching finds nothing) offers an image search instead: it writes a fenced
`image-search` block (`{"query": "…", "kind": "person" | "logo"}`), which the panel shows as a card with **Bing
Images** and **Google Images** buttons that open the search in the browser, and **Paste Image to …**, enabled once an
image is on the clipboard. The user right-clicks the image they want, chooses Copy Image, and pastes it: it opens in the
same cropping panel as Paste Image and Choose Image File, to crop and save to the open contact. The agent searches for
the person's face first, and offers the company's logo only when asked or when no photo is likely.

## Contact details

Clicking a contact opens its details in the drawer at the right, to read: only the fields filled in, grouped as in
Outlook, with the website and any web addresses in the notes (with or without `https://`, such as `researchgate.net`) as links that open in the browser. The pencil beside the close button opens the form to edit them; **Save Changes**
or **Cancel** goes back to reading. A new contact opens in the form, and so does a contact with changes not yet saved.

When a contact is saved with a new or changed website, the client asks `POST /api/contacts/{id}/website-icon`
(`src-tauri/src/website_icons.rs`) to fetch the site's favicon: the icons its home page links to, the smallest at
least 32 pixels first, then `/favicon.ico` (PNG, JPEG, WebP, GIF or ICO, no SVG). Sites that turn automated requests
away, such as those behind Cloudflare's bot check, give none; for them, and any site whose icon cannot be had, the
icon is asked of Google's favicon service and then DuckDuckGo's, each for the site's host name and then its main
domain (`ubs.com` for `advisors.ubs.com`), which sends that address to them. Both answer 404 when they have no icon,
so no stand-in is kept. The file is kept exactly as it is served, in the user's OneDrive app folder beside the card scans (`Apps/Better Contacts/Website icons`), and an
open extension on the contact (`com.bettercontacts.websiteIcon`) records the file and the site. The details show it
to the left of the website.

The avatar menu's **Use Website Favicon** asks `POST /api/contacts/{id}/website-icon/image` for the icon made ready to
use as the contact's image, and opens it in the cropping panel. An icon smaller than 128 × 128 pixels is shown to the
AI agent chosen in Settings, its pixels enlarged as blocks, and the agent redraws it as SVG: faithful to the icon, but
with smooth curves and clean edges in place of the jagged pixels. The server checks the drawing as it does the drawn
logos (no scripts, links, external images or styles) and renders it at 128 × 128 with resvg, as a PNG. This costs one
request to the AI agent each time; without an agent, or if its drawing cannot be used, the icon is instead enlarged to
fit 128 × 128 (Lanczos), centered on a transparent square.

Clearing the website removes the icon, and deleting the contact deletes it. Accounts without OneDrive get no icons.

The **LinkedIn profile** field, under Work, has no counterpart in Outlook, whose contacts have room for one website
only. The app keeps it in an open extension on the contact (`com.bettercontacts.social`, field `linkedIn`), so Outlook
and phones do not show it. The server accepts only an address on linkedin.com, typed with or without `https://`, and
keeps it as `https://…` without its query string. `GET /api/contacts/{id}` reads it in the same request as the
contact, and the AI agent sees it as each contact's `linkedIn`. **Search LinkedIn in Browser**, beside the field (the last in Work),
opens LinkedIn's people search for the contact's name and company in the user's own browser, to copy the profile's
address from.

A contact with a LinkedIn profile whose avatar shows only its initial gets the profile's picture as its image:
`POST /api/contacts/{id}/photo/linkedin` (`src-tauri/src/contact_photos.rs`) reads the public profile page, as any
visitor who is not signed in sees it, with the app's own User-Agent, and takes the picture LinkedIn gives for sharing
the page (`og:image`), only when it is a member's profile picture on `media.licdn.com` (200 × 200). It is saved as any
other image is: as the contact's image in Outlook, with its source recorded as `linkedin` and the picture kept whole
as the original in OneDrive, so **Adjust Cropping** works on it. The client asks just after a LinkedIn address is
saved, and when a contact with one is opened showing only its initial; on opening, a contact whose image the person
removed keeps its initial, and each profile is asked about once a session. Nothing is saved when LinkedIn sends the
visitor to sign in, or the member has no picture or shows it only to members. Find Image's web search still never
takes images from LinkedIn.

## Search and phone numbers

The search box (`client/src/contactSearch.ts`) looks in each contact's name, company, job title, email addresses, phone
numbers, postal addresses and notes, all of which come with the contact list. Every word typed must be found, in any
order. A word of digits and phone punctuation also matches the digits of a phone number however it is stored, with or
without its country code: `02079460123` finds `+44 20 7946 0123`.

**Settings → Phone numbers** chooses how numbers are shown, separately for U.S. and international numbers, in the list,
the cards and the contact details (`client/src/phoneNumbers.ts`, with libphonenumber-js). The default, **As stored in
Outlook**, shows them unchanged. Saving or creating a contact in the app stores all its numbers in Outlook in the chosen
formats, the ones not edited too (`formattedPhones` in `ContactDrawer.tsx`); contacts not saved here keep their numbers
as they are. The edit form shows the stored number. The U.S. format covers every +1 number, and ten-digit numbers without a country code. International numbers need
their country code; anything that is not one complete phone number is shown as stored.

## Business card scans

The contact drawer's **Business card** section holds scans of a contact's card. Outlook contacts have nowhere to keep them, so each scan is saved as a file in the user's OneDrive app folder (`Apps/Better Contacts/Card scans`). Accounts without OneDrive keep them instead as attachments on messages in a **Better Contacts card scans** mail folder, one message per scan. An open extension on the contact (`com.bettercontacts.cardScans`) lists its scans and where each one is. The client shrinks each image to at most 2400 pixels and re-encodes it as a JPEG, which also removes camera metadata such as location. Deleting a contact deletes its scans; duplicating one does not copy them.

Users who signed in before scans were added are asked to sign in again once, to approve the new permissions.

### New contact from a card

The **From card** button next to **New contact** (also **New Contact from Card…** in the contact list's right-click menu) makes a contact from a scanned business card: a PDF, or a JPEG, PNG, or WebP image. The client renders the first two pages of a PDF (the card's front and back) with pdf.js, which is loaded only when needed. It sends smaller copies of the pages to `POST /api/llm/read-card` (`src-tauri/src/card_reader.rs`), which asks the chosen AI agent for the fields printed on the card through a JSON schema: a forced tool call for Claude, a strict structured response for ChatGPT. The new contact form opens with those fields filled in for the user to check, and the pages are saved as the contact's card scans when it is created. Details with no field of their own, such as fax numbers or social media profiles, go in the notes. A ChatGPT model must accept images.

The button opens the app's own file picker rather than the system file dialog, so it shows large thumbnails (images, and PDF first pages drawn with pdf.js) the same way on Linux, macOS and Windows. Its **System dialog…** button falls back to the system dialog. The picker opens in a window of its own that can be moved and resized (`src-tauri/src/picker_window.rs`). The main window starts a session with `POST /api/files/picker`, passing its theme colors. The desktop app then opens the picker window at the same address with `?file-picker=<id>`; in browser mode the page opens it as a popup. The picker window reports the choice to `POST /api/files/picker/<id>/outcome` (or, for a file chosen with the system dialog, uploads it to `/upload`). The main window waits on `GET /api/files/picker/<id>/outcome` and takes it from there. Closing the window counts as Cancel. If no window can be opened, for example when a browser blocks the popup, the picker appears as a dialog in the main window instead. Users who prefer the system dialog can make it the default in **Settings → Business cards** (`cardFileDialog`, saved with the other settings in the Microsoft account). The Rust server (`src-tauri/src/files.rs`) lists the standard folders, mounted drives and folder contents (`GET /api/files/places`, `/list`, `/content`). These routes read the user's disk, so they only answer the app's own pages: requests with another host name, origin or `Sec-Fetch-Site` are refused. They show only folders, PDFs and JPEG, PNG and WebP images in the home folder and on drives, and leave out hidden files.

Thumbnails come from the operating system (`GET /api/files/thumbnail`, `src-tauri/src/thumbnails.rs`), so the picker doesn't download whole PDFs or full-size images. On Linux they come from the shared freedesktop thumbnail cache (`~/.cache/thumbnails`) that the file manager fills. A missing one is made with the system's thumbnailer for the file type (from `/usr/share/thumbnailers`) and saved back to that cache, so the file manager can use it too. On macOS, Quick Look (`qlmanage`) makes them, and they're kept in the app's cache folder. On Windows they come from the Shell, the same cache File Explorer uses. When the system has no thumbnail, the picker draws a PDF's first page with pdf.js, or shows the image file itself. Folders and places show the operating system's own folder icons (`GET /api/files/icon`, `src-tauri/src/folder_icons.rs`). On Linux they come from the desktop's icon theme, found as the freedesktop Icon Theme Specification describes, with special icons for Home, Downloads and the other standard folders and for drives. On macOS they come from Finder's icons (`NSWorkspace`), and on Windows from the Shell's.

## Contact images

Avatars show the image stored on each Outlook contact, or the contact's initial when it has none. For a contact
without an image, Better Contacts can look one up from its email addresses:

- **Gravatar**, asked with a SHA-256 hash of the address.
- **GitHub**, asked with the address itself; only an account whose public email is exactly that address counts.
- **Wikipedia**, by the contact's name: the image on Wikidata or the English Wikipedia article of a notable person with
  that exact name (`src-tauri/src/wikipedia_photos.rs`). Automatic lookups only take a person whose entry names the
  contact's company; Find Image offers the only person with the name, linked to the article to check.
- **The company's logo**, when no image of the person is found: the icon the company publishes on its own website,
  found from the contact's business home page or work email domain (free email providers are skipped), or from the
  company name in a built-in list of about 11,000 listed companies (`src-tauri/data/company-sites.tsv`, built from
  Wikidata by `scripts/build-company-sites.py`). When the site has no usable icon, the company's logo on Wikimedia
  Commons is used. Only public sites are fetched, never local or private addresses. When nothing else finds the
  company, **Find Image** can ask the AI agent chosen in Settings for its website, sending only the company name.

Before looking a company logo up anywhere, the app reuses one already saved here on another contact at the same
company (only an image saved as a company logo, never someone's own image). A wide logo with an icon beside its name is
offered cropped to the icon, found by a gap or by color (like Southwest's heart); any image that is not square can be
cropped by hand, fitted to its content with **Fit** (with a slight margin while **Add Padding** is checked, or tight to it without), and saved with a **Transparent background**, taking out a plain
background when it has none, or with **Extend background**, which fills empty space at the edges of the circle (and
blank bars along the image's edges, like letterboxing) with a blurred, mirrored repeat of the image's own edges. When nothing is found, **Ask the AI to draw the logo** has the AI agent look the logo up on
the web and draw two or three SVG versions to choose from; drawings with scripts, links or external files are refused.

**Find Image is turned off for now** (`findImageEnabled` in `client/src/features.ts`); its code is kept, and what
follows describes it when on. Choose Image File, Paste Image, Adjust Cropping and Delete Avatar Image still work.

An image of the person's face always comes first; the company logo is only the fallback. **Find Image** looks in one
place at a time, quickest first: Gravatar and GitHub, Wikipedia, then the web with the AI agent; then, only if no face
was found, a coworker's saved logo, the company's website (every large icon it has, the picture its home page gives
for sharing, and the official logo the built-in directory names), Wikimedia Commons (a search for "<company> logo",
free and with no key), and the web for the logo. These come from `GET /api/photos/logos?from=site|commons`
(`src-tauri/src/logo_images.rs`). The same image found in two places is shown only once. The free places are asked in the
background from the start, so they are ready when their turn comes; the AI agent is only asked when its turn comes. It
shows only the place it is looking now. At the first image found it shows nothing but that image, whole, with **Use
This Image**, **Keep Looking** and **Update Search Name** beside it. Update Search Name opens a box to type a
different name to search for: the company's name when the image is a logo (looked up by that name alone, not the
contact's website or email domains, and only in the places for logos), otherwise the person's name (every place
again). Images already shown are not shown again. The view that says nothing more was found has it too. While Find Image is
open, an image pasted anywhere outside a text box (Ctrl+V, or ⌘V on a Mac), such as one copied from a web page with
Copy Image, opens to crop like a picture file. Keep Looking shows the next image found, or goes back to searching, with
only the progress line, at the next place. Use This Image opens the image to crop, with Fit and the background
choices, before saving it. Those are the only three views: searching, the image found, and cropping. When every place
has been searched, the searching view says so and offers **Draw the Logo** (an AI drawing, once no face was found;
each drawing is shown like an image found) and **Choose Image File…**. The × in the panel's corner, or Escape, closes
it.

With a Claude model chosen in Settings and **Search the web with the AI agent** on, Find Image also has the model search
the web as a person would (`src-tauri/src/web_photos.rs`): for images of the person, from their name, job title and
company, and for the company's logo only when no face and no logo were found otherwise. The app downloads the images it names (never from
LinkedIn, Facebook, Instagram, X, TikTok or Pinterest), shows them to the model, and offers every one it judges
right, best first, with its reason; its first choice is marked **AI**. The contact's email address is never sent.
Automatic lookups for new contacts never use the AI agent, so they cost nothing.

Click or right-click the avatar in the drawer header (or press Enter, Space or Shift+F10 on it) for its menu:

- **Find Image**, for a contact without an image, looks the contact up now.
- **Adjust Cropping**, for a contact with an image, opens the original image again with the crop and background
  choices made last time. Outlook keeps only the small square cut from it, so each time an image is saved the client
  also uploads the original (shrunk to at most 2048 pixels when larger) to the user's OneDrive app folder
  (`Apps/Better Contacts/Contact images`, one file per contact, named by a hash of its id) through
  `PUT /api/contacts/{id}/photo/original`. The contact's `com.bettercontacts.photo` extension records the file
  and the choices. Choosing another image, deleting the image or deleting the contact removes the file. An image saved
  before originals were kept, or one whose original could not be saved, opens as the saved square instead.
- **Find a Different Image**, for a contact with an image, searches again as Keep Looking does, passing over the
  image the contact already has (the same Gravatar, GitHub or Wikipedia image, or the same company's logo).
- **Choose Image File…** uses a JPEG, PNG, or WebP picture.
- **Paste Image** opens the image on the clipboard to crop, such as one copied from a web page with Copy Image. It is
  disabled when the clipboard holds no image. The app's server reads the system clipboard (`GET /api/clipboard/image`,
  `src-tauri/src/clipboard.rs`, with the `arboard` crate), since it runs on the same computer: browsers ask permission
  before a page reads the clipboard, and Firefox cannot be asked whether it holds an image at all. When the menu opens,
  `?check=1` asks only whether there is an image.
- **Delete Avatar Image…** takes the image off the contact. Microsoft Graph has no way to remove a contact's image,
  only to replace it, so the contact's initial, drawn like its avatar, is saved in its place for Outlook and phones to
  show. The image carries a mark (a PNG text chunk), and this app shows its own avatar for it instead.

A new contact is looked up as its email addresses are filled in. The image is shown with the page it came from, and saved to the Outlook contact only when accepted, so
Outlook and phones show it too. Placeholder addresses (`example.com`, `.test`, no-reply addresses) are never looked
up. Each source can be turned off under Settings → Contact images.

In the card view, right-clicking a contact's avatar when it shows an image (not the initial) adds **Copy Image** to the
contact's menu. The client sends the image to `POST /api/clipboard/image` (`src-tauri/src/clipboard.rs`), which puts
it on the system clipboard with arboard: browsers may not write images there. The server keeps its clipboard handle
while it runs, since on Linux copied content is served by the app that copied it.

## Zoom

**Ctrl** with **+** or **−** (on a Mac, **Command**) makes the whole app bigger or smaller, and **Ctrl+0** goes back to
100%, in steps from 30% to 400% like a browser's. The page catches the keys (`client/src/zoom.ts`) and asks the
desktop app to zoom (`POST /api/zoom`, `src-tauri/src/zoom.rs`), which zooms every window, the file picker's too. The
level is kept in `zoom.json` in the app's data folder, so the app opens at it next time. In a browser, the browser's
own zoom works as usual.

## For developers

These sections are for people building or changing Better Contacts.

### How it is built

- `client/` is the React interface. The application shell comes from the private `@finding-order/standard-layout` package. Better Contacts supplies its activity items, contact/filter sidebars, controlled editor tabs, settings content, and status items without maintaining a second workbench implementation.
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

When a sibling `../fo-standard-layout` checkout is present, development mode resolves the layout and browser-auth modules directly from that source tree. Changes to the shared component and its CSS then update through Vite HMR without reinstalling the Git dependency. Release builds use the Git-hosted package revision.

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
as `v0.2.0`. The installer is the run's artifact, `better-contacts-windows`. The client's shared layout package is in
the private `findingorder/fo-standard-layout` repository, so the workflow needs the `LAYOUT_DEPLOY_KEY` secret: the
private half of a read-only deploy key on that repository. The installer is not code-signed, so Windows SmartScreen
warns before its first run. It needs Microsoft's WebView2 runtime, which Windows 10 and 11 include and the installer
fetches when missing.

The Mac disk image (a `.dmg`) is built the same way on a Mac machine (`.github/workflows/macos.yml`, **macOS build**,
artifact `better-contacts-macos`), with the same secret. It holds one universal app for Apple Silicon and Intel Macs.
It is not signed or notarized, so macOS refuses it at first: right-click the app and choose **Open**, or allow it
under **System Settings → Privacy & Security**. If macOS says the app is damaged, run
`xattr -cr "/Applications/Better Contacts.app"` in Terminal. Mac build minutes count ten times against the GitHub
Actions allowance of a private repository.

### App icon

The desktop icon is the same lucide `Contact` icon used for the window logo and favicon, drawn in blue (`src-tauri/icons/app-icon.svg`). To regenerate the icon files after changing the SVG, run `npx tauri icon src-tauri/icons/app-icon.svg`, then delete the generated `android/`, `ios/`, `Square*.png`, and `StoreLogo.png`.

## License and copyright

Copyright © 2026 Finding Order Software LLC.

Better Contacts is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General
Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any
later version. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied
warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the full license in [LICENSE](LICENSE).

Contributions are accepted under the [contributor license agreement](CLA.md), which you accept by submitting one.
