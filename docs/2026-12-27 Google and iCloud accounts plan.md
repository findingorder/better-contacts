# Google and iCloud accounts in Better Contacts

**Status:** plan only. Development has not started and is not scheduled.

## Context

Better Contacts works only with contacts in Microsoft's cloud. This plan covers what it takes to offer every feature to people whose contacts are in a gmail.com account, and explores the same for iCloud. It is a plan only; nothing has been built.

**Decided:** one signed-in account at a time, chosen at sign-in. For Google, files go in a visible **Better Contacts** folder in My Drive. The work is in two phases: **Google first, iCloud later**. An Apple Developer membership may be bought for phase 2, but not now, and phase 1 does not need it.

## How hard is it?

| Part | Difficulty | Why |
| --- | --- | --- |
| Provider layer | Medium | Microsoft Graph is called directly from 7 Rust files, about 40 calls. The client is already isolated: it calls only the app's own `/api/*` routes. |
| Google | Medium | Every feature has a home, and some fit better than in Outlook. The work is lossless field mapping, a new sign-in flow, and Google's app verification. |
| iCloud | Medium to hard | Contacts work over CardDAV, with an app-specific password. Files and settings need CloudKit, which requires a paid Apple Developer membership, or a more limited substitute. |

Google can reach full parity. iCloud probably can too, using CloudKit, once two things are tested (see Phase 2).

## Phase 1: Google

### Provider layer (no change for users)

Keep the app's current contact JSON (`displayName`, `businessPhones`, `emailAddresses`, …) as the common format. The client, search, phone formatting and AI agent then keep working, and each provider translates to and from it.

Add `src-tauri/src/providers/` with an enum, `Provider { Microsoft, Google }`, and one module each. iCloud becomes a third later. Keep contacts and file storage as separate parts of a provider, since iCloud will use a different service, and possibly a second sign-in, for each. Operations:

- **Contacts:** list, get, create, update, delete. Changes arrive already checked by `contact_changes()` in `contacts.rs`.
- **Image:** get, save, delete.
- **App data on a contact:** read and write a named record (favorite, social, photo, cardScans, websiteIcon).
- **Files:** save, read, thumbnail, delete, by folder and name.
- **Settings:** load, save. `settings_from()` in `settings.rs` stays shared.
- **Capabilities:** provider name, fields it supports, where files are kept. The client uses these to hide fields and word its text.

Move Graph paths, `$expand` queries, the mailbox fallback for scans and the placeholder-image trick into the Microsoft module. Files that change: `contacts.rs`, `contact_queries.rs`, `contact_photos.rs`, `card_scans.rs`, `website_icons.rs`, `settings.rs`, `server.rs`, with `graph.rs` and `auth.rs` moving under the Microsoft module. Rename `ApiError::Graph` to a provider-neutral error. Clear the in-memory contact and image caches (`KEPT`, `NO_PHOTO`) when the account changes.

Existing Microsoft data, extension names and the saved sign-in file must stay readable, so nobody has to sign in again.

### Sign-in

- Google blocks sign-in inside an embedded window, which is what the app uses now. **Sign in with Google** must open the user's browser, using `open_in_browser` from `contact_photos.rs`. The app window waits on `/auth/status`; the browser tab ends on a "You can close this tab" page.
- Reuse the PKCE, pending sign-in and refresh code in `auth.rs`, with a `http://127.0.0.1:<port>` redirect.
- Google's documentation calls the client secret optional for desktop apps, but developers report that the token request fails without it. Test this. If it is needed, supply it at build time from a GitHub Actions secret, not in this public repository. People building their own copy would use their own client.
- Permissions: `contacts`, `drive.file`, and basic profile. Users can decline individual permissions, so check what was granted: contacts are required, and without Drive only the file features are off.

### Where each feature goes

| Feature | In Google |
| --- | --- |
| Contact list, search, editing | People API; up to 1,000 contacts per page |
| Favorites | The **Starred** group, so stars also show in Google Contacts |
| Categories | Labels (contact groups), created when needed |
| LinkedIn | A web address on the contact, so it shows in Google Contacts too |
| Image source, crop, scan list, icon record | `clientData` on the contact |
| Contact image | `updateContactPhoto`; Google also has a real delete, so no placeholder image is needed |
| Card scans, original images, website icons | **Better Contacts** folder in My Drive |
| App settings | A settings file in that folder |
| AI agent | The same tools; replace "Outlook" in the prompts with the provider's name |

### Field mapping: the main risk

Updating a Google field replaces its whole list. A careless save could therefore erase phone numbers or custom labels the app does not show.

- On save, read the latest contact, change only the entries that were edited, keep all others with their labels, and send Google's `etag`. If the contact changed meanwhile, read it again and merge once more.
- Send changes one at a time, as Google asks.
- Google allows any number of phones, addresses, emails and employers, each with any label. Add an **Other phones** list to the common format and form so extra mobiles, faxes and custom labels are visible. Extra addresses and employers are kept unchanged.
- Manager, assistant, spouse and children map to relations; prefix, suffix and phonetic names to the name; department, office and phonetic company name to the organization.
- **Initials** has no Google equivalent, and **File as** is not in Google's list of updatable fields. Hide both.
- Google birthdays can lack a year. Carry that through the form instead of inventing one.

### Google's approval (needs the app's owner)

- The contacts permission is classed as sensitive. Until Google verifies the app, users see an "unverified app" warning and the project is limited to 100 new users over its lifetime. In testing mode, sign-ins expire after 7 days.
- Verification needs a public home page, a privacy policy on the same verified domain, a reason for each permission, and a demo video. Google says it can take up to 10 days.
- `drive.file` is non-sensitive. Neither permission is restricted, so the yearly third-party security assessment should not apply. Confirm both in the Google Cloud console.
- The privacy policy must say that contact details go to the user's chosen AI provider when they use the AI agent. Check this against Google's user data policy before applying.

### Client and documents

- Sign-in screen: one button per provider (`App.tsx`, `standard-layout/auth/client.tsx`). **Settings → Account** names the provider and switches accounts.
- Replace fixed "Outlook", "OneDrive" and "Microsoft account" wording using the provider's capabilities: `DataSettings.tsx`, `AccountSettings.tsx`, `ContactDrawer.tsx`, `CardScans.tsx`, `PhotoSettings.tsx`, `AskPanel.tsx`, `App.tsx`.
- README: it currently says Google is not supported, and much of its argument is about Outlook. Rewrite those parts, the permissions and the developer setup.

### Order of work

1. **Start Google's paperwork:** Cloud project, home page, privacy policy. This is the longest wait.
2. **Google trial:** with a test account, check the client secret, image quality after saving, and whether `clientData` survives edits in Google Contacts and on Android, and how much it holds. If it doesn't survive, keep those records in the Drive folder.
3. **Provider layer**, released by itself with Microsoft only, so any regression is easy to trace.
4. **Google**, first with test users, then for everyone once verified.

Claude's own time: about 85,000 tokens of code and edits (provider layer 25,000, Google 60,000), or roughly 10 minutes of writing. Builds, fixes and tests come on top. The calendar is set by Google's review and by trying things with real accounts.

### Verification

- **Unit tests:** contact → provider → contact round trips for Google, with several mobiles, custom labels, two employers, a birthday without a year, and unknown fields. After a one-field edit, everything else must be identical.
- **Adapter tests** against a local fake server: paging, throttling, `etag` conflicts, expired sign-in, declined Drive permission.
- **Microsoft regression**, before releasing the provider layer: `cargo test`, the client build, then every README feature with `mise run dev` on a real account, including existing favorites, scans, crops and settings.
- **A real Google test account:** the same feature pass, checking results in Google Contacts on the web and on a phone. Repeat Google sign-in in the desktop app on Linux, Windows and macOS, since it leaves the app window.

## Phase 2: iCloud (later)

Not scheduled. Start when the Apple Developer membership is bought, or when the substitute storage below is judged good enough.

### Contacts

- iCloud offers contacts and their images over CardDAV, as vCards. Read and write one card per contact, using `ETag` to avoid overwriting newer changes. Change only the edited lines and keep all others, including Apple's custom labels.
- **Sign-in:** the user turns on two-factor authentication, creates an app-specific password on Apple's account site, and pastes it with their Apple Account email. Keep it with `write_private()` in `storage.rs`, like the AI key. Better Contacts could then no longer say it never handles a password.
- **Images:** Apple lists 224 KB per contact image, and 256 KB for a whole imported card.
- **Groups** are separate cards: leave them out of the contact list and map them to categories.
- **Favorites and app data:** use `X-` lines in the vCard if they survive edits elsewhere; otherwise keep them in the file storage, by contact UID.

### Files and settings

Apple has no web API for a user's iCloud Drive, so the choices are:

| Storage | Works on | Catch |
| --- | --- | --- |
| **CloudKit** (recommended): the app's private area in the user's iCloud storage | Linux, Windows, macOS | Apple Developer membership, $99 a year; a second sign-in; files are not visible in iCloud Drive |
| **iCloud Mail folder**, like today's fallback for accounts without OneDrive | Linux, Windows, macOS | Only for people who use iCloud Mail |
| **iCloud Drive folder on the computer** | macOS, and Windows with iCloud for Windows | Nothing for Linux |

The membership would also allow the Mac app to be signed and notarized.

### Go or no-go test

With a test Apple Account, check that:

1. CardDAV sign-in and address book discovery work. One developer reports valid app-specific passwords being refused.
2. Images save at a useful quality, and custom labels and groups survive a save.
3. `X-` lines survive a save, then an edit on an iPhone and on icloud.com.
4. CloudKit's web sign-in can return to a desktop app, Linux included, and can use private storage. One developer reports private requests being refused.

Build iCloud if 1 and 2 pass. If 3 fails, app data moves to the file storage. If 4 fails, use the mail folder.

## Sources

- Google: [native app sign-in](https://developers.google.com/identity/protocols/oauth2/native-app), [token expiry](https://developers.google.com/identity/protocols/oauth2), [sensitive scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification), [verification FAQ and user cap](https://support.google.com/cloud/answer/13463817), [unverified apps](https://support.google.com/cloud/answer/7454865), [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth), [contact fields](https://developers.google.com/people/api/rest/v1/people), [updating contacts](https://developers.google.com/people/api/rest/v1/people/updateContact), [deleting images](https://developers.google.com/people/api/rest/v1/people/deleteContactPhoto), [client secret reports](https://discuss.google.dev/t/desktop-oauth-pkce-exchange-returns-invalid-request-after-successful-loopback-callback-with-no-client-secret/390526)
- iCloud: [contact limits](https://support.apple.com/en-us/103188), [CardDAV access overview](https://developer.nylas.com/docs/cookbook/contacts/list-contacts-icloud/), [refused password report](https://developer.apple.com/forums/thread/845152), [no iCloud Drive web API](https://developer.apple.com/forums/thread/733237), [CloudKit web services](https://developer.apple.com/library/content/documentation/DataManagement/Conceptual/CloudKitWebServicesReference), [CardDAV standard](https://www.rfc-editor.org/rfc/rfc6352.html)
