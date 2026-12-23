export interface Contact {
  id: string;
  displayName: string | null;
  givenName: string | null;
  surname: string | null;
  companyName: string | null;
  jobTitle: string | null;
  businessHomePage?: string | null;
  emailAddresses: ContactEmailAddress[];
  businessPhones: string[];
  homePhones: string[];
  mobilePhone: string | null;
  favorite?: boolean;
  /** The first of the contact's business card scans (the front), whose thumbnail the card view shows. */
  cardScanId?: string | null;
  /** Changed when a photo is saved here, so avatars load the new one instead of the one the window kept. */
  photoVersion?: number;
}

export interface ContactEmailAddress {
  name: string | null;
  address: string | null;
}

export interface ContactAddress {
  street: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  countryOrRegion: string | null;
}

export interface ContactDetails extends Contact {
  title?: string | null;
  middleName?: string | null;
  generation?: string | null;
  initials?: string | null;
  nickName?: string | null;
  fileAs?: string | null;
  yomiGivenName?: string | null;
  yomiSurname?: string | null;
  yomiCompanyName?: string | null;
  department?: string | null;
  profession?: string | null;
  officeLocation?: string | null;
  businessHomePage?: string | null;
  assistantName?: string | null;
  manager?: string | null;
  spouseName?: string | null;
  personalNotes?: string | null;
  birthday?: string | null;
  children?: string[];
  categories?: string[];
  imAddresses?: string[];
  homeAddress?: ContactAddress | null;
  businessAddress?: ContactAddress | null;
  otherAddress?: ContactAddress | null;
  primaryEmailAddress?: ContactEmailAddress | null;
  secondaryEmailAddress?: ContactEmailAddress | null;
  tertiaryEmailAddress?: ContactEmailAddress | null;
}

export type ContactChanges = Partial<Omit<ContactDetails, "id" | "favorite">>;

export interface UserSettings {
  accentColor: string;
  leftSidebarWidth: number;
  /** The text size used throughout the app, in pixels; 13 is the size the app was designed at. */
  fontSize: number;
  tableThemeFamilyId: string;
  tableDensity: "compact" | "comfortable" | "spacious";
  tableRowHeight: number;
  tableHeaderHeight: number;
  tableShowRowBorders: boolean;
  tableShowColumnBorders: boolean;
  tableStripedRows: boolean;
  tableUseAccentColor: boolean;
  tableCustomColor: string;
  tableTemperature: "warm" | "cool";
  cardFileDialog: CardFileDialog;
  photoLookupGravatar: boolean;
  photoLookupGitHub: boolean;
  photoLookupLogo: boolean;
  photoLookupAi: boolean;
}

/** How New contact from card chooses a file: the app's own picker with thumbnails, or the system file dialog. */
export type CardFileDialog = "app" | "system";

export async function fetchContacts(): Promise<Contact[]> {
  const res = await fetch("/api/contacts");
  if (res.status === 401) throw new Error("UNAUTHENTICATED");
  if (!res.ok) throw new Error("Failed to fetch contacts");
  return res.json();
}

async function contactResponse<T>(response: Response, failureMessage: string): Promise<T> {
  if (response.status === 401) throw new Error("UNAUTHENTICATED");
  if (response.status === 404) throw new Error("This contact is no longer available.");
  if (!response.ok) throw new Error(failureMessage);
  return response.json();
}

export async function fetchContact(id: string, signal: AbortSignal): Promise<ContactDetails> {
  const response = await fetch(`/api/contacts/${encodeURIComponent(id)}`, { signal });
  return contactResponse(response, "Could not load the contact details.");
}

export async function updateContact(id: string, changes: ContactChanges): Promise<ContactDetails> {
  const response = await fetch(`/api/contacts/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(changes),
  });
  return contactResponse(response, "Could not save the contact. Check the details and try again.");
}

export async function createContact(contact: ContactChanges): Promise<ContactDetails> {
  const response = await fetch("/api/contacts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(contact),
  });
  return contactResponse(response, "Could not create the contact. Check the details and try again.");
}

export async function duplicateContact(id: string): Promise<ContactDetails> {
  const response = await fetch(`/api/contacts/${encodeURIComponent(id)}/duplicate`, { method: "POST" });
  return contactResponse(response, "Could not duplicate the contact. Try again.");
}

export async function deleteContact(id: string): Promise<void> {
  const response = await fetch(`/api/contacts/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (response.status === 401) throw new Error("UNAUTHENTICATED");
  // Already gone is as good as deleted.
  if (!response.ok && response.status !== 404) throw new Error("Could not delete the contact. Try again.");
}

export async function updateContactFavorite(id: string, favorite: boolean): Promise<{ favorite: boolean }> {
  const response = await fetch(`/api/contacts/${encodeURIComponent(id)}/favorite`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ favorite }),
  });
  return contactResponse(response, "Could not update the favorite. Try again.");
}

/** A scan of a contact's business card, kept in the user's OneDrive app folder or, without OneDrive, the mailbox. */
export interface CardScan {
  id: string;
  contentType: string;
  added: string;
  store: "oneDrive" | "mailbox";
}

function cardScansPath(contactId: string) {
  return `/api/contacts/${encodeURIComponent(contactId)}/scans`;
}

/** The scan image, for an <img> source. */
export function cardScanUrl(contactId: string, scanId: string) {
  return `${cardScansPath(contactId)}/${encodeURIComponent(scanId)}`;
}

export function contactPhotoUrl(contactId: string, version = 0) {
  return `/api/contacts/${encodeURIComponent(contactId)}/photo?v=${version}`;
}

/**
 * How a photo can be found for a contact without one, in the order tried: a person's own photo on Gravatar or
 * GitHub, then their company's logo from its website. `ai` lets Find photo ask the AI model for a company's website
 * when the contact has none; it costs the person, so it is never used by the automatic lookup on a new contact.
 */
export type PhotoSource = "gravatar" | "github" | "logo" | "ai";
const personSources = ["gravatar", "github"] as const;

export const photoSourceNames: Record<PhotoSource, string> = { gravatar: "Gravatar", github: "GitHub", logo: "the company’s website", ai: "the AI model" };

export interface FoundPhoto {
  image: Blob;
  source: "gravatar" | "github" | "logo";
  /** The public page the photo belongs to, to check whose it is. */
  page: string;
  /** The email address or company domain it was found for. */
  foundFor: string;
}

/** What a company logo is looked up from. */
export interface PhotoCompany {
  name: string | null | undefined;
  website?: string | null;
}

/**
 * The first photo found: for each address, each person source in order; then, for a contact with a company, its
 * logo, from its website or work email domain, or the AI model's answer when `allowAi`.
 */
export async function findContactPhoto(emails: readonly string[], sources: readonly PhotoSource[], options: {
  company?: PhotoCompany;
  allowAi?: boolean;
  signal?: AbortSignal;
} = {}): Promise<FoundPhoto | null> {
  const { company, allowAi = false, signal } = options;
  const addresses = [...new Set(emails.map((email) => email.trim().toLowerCase()).filter((email) => email.includes("@")))];
  const people = personSources.filter((source) => sources.includes(source));
  if (people.length) {
    for (const email of addresses) {
      const response = await fetch(`/api/photos/lookup?${new URLSearchParams({ email, sources: people.join(",") })}`, { signal });
      if (!response.ok) continue;
      const source = response.headers.get("X-Photo-Source");
      if (source !== "gravatar" && source !== "github") continue;
      return { image: await response.blob(), source, page: response.headers.get("X-Photo-Page") ?? "", foundFor: email };
    }
  }
  const companyName = company?.name?.trim();
  if (!sources.includes("logo") || !companyName) return null;
  const query = new URLSearchParams({ domains: [company?.website ?? "", ...addresses].filter(Boolean).join(","), company: companyName });
  if (allowAi && sources.includes("ai")) query.set("ai", "1");
  const response = await fetch(`/api/photos/logo?${query}`, { signal });
  if (!response.ok) return null;
  return {
    image: await response.blob(), source: "logo",
    page: response.headers.get("X-Photo-Page") ?? "", foundFor: response.headers.get("X-Photo-For") ?? companyName,
  };
}

/** Whether there is anything to look a photo up from. */
export function canLookUpPhoto(emails: readonly string[], sources: readonly PhotoSource[], company?: PhotoCompany) {
  const hasPersonSource = personSources.some((source) => sources.includes(source));
  return (hasPersonSource && emails.some((email) => email.includes("@"))) || (sources.includes("logo") && Boolean(company?.name?.trim()));
}

/** Where a saved photo came from: recorded with it, so a company logo can later be updated with Find newer logo. */
export interface PhotoOrigin {
  source: "gravatar" | "github" | "logo" | "file";
  /** For a logo, the company domain it is the logo of. */
  domain?: string;
}

export function photoOrigin(photo: FoundPhoto): PhotoOrigin {
  return photo.source === "logo" ? { source: "logo", domain: photo.foundFor } : { source: photo.source };
}

export async function saveContactPhoto(contactId: string, image: Blob, origin: PhotoOrigin): Promise<void> {
  const query = new URLSearchParams({ source: origin.source, domain: origin.domain ?? "" });
  const response = await fetch(`/api/contacts/${encodeURIComponent(contactId)}/photo?${query}`, {
    method: "PUT", headers: { "Content-Type": image.type }, body: image,
  });
  if (response.status === 401) throw new Error("UNAUTHENTICATED");
  if (!response.ok) throw new Error(await serverMessage(response, "Could not save the photo. Try again."));
}

export async function deleteContactPhoto(contactId: string): Promise<void> {
  const response = await fetch(`/api/contacts/${encodeURIComponent(contactId)}/photo`, { method: "DELETE" });
  if (response.status === 401) throw new Error("UNAUTHENTICATED");
  if (!response.ok) throw new Error(await serverMessage(response, "Could not delete the photo. Try again."));
}

/** Where the contact's photo came from, when it was saved here. */
export async function fetchPhotoOrigin(contactId: string, signal?: AbortSignal): Promise<Partial<PhotoOrigin>> {
  const response = await fetch(`/api/contacts/${encodeURIComponent(contactId)}/photo/source`, { signal });
  if (!response.ok) return {};
  const body = await response.json() as { source?: unknown; domain?: unknown };
  const source = ["gravatar", "github", "logo", "file"].find((name) => name === body.source) as PhotoOrigin["source"] | undefined;
  return { source, domain: typeof body.domain === "string" && body.domain ? body.domain : undefined };
}

/** The company's current logo, looked up now (Wikidata, then the AI model), rather than the built-in one. */
export async function findNewerLogo(domain: string, company: string, signal?: AbortSignal): Promise<FoundPhoto | null> {
  const response = await fetch(`/api/photos/newer-logo?${new URLSearchParams({ domain, company })}`, { signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(await serverMessage(response, "Could not look for a newer logo. Try again."));
  return {
    image: await response.blob(), source: "logo",
    page: response.headers.get("X-Photo-Page") ?? "", foundFor: response.headers.get("X-Photo-For") ?? domain,
  };
}

/** Opens a found photo's page: in the default browser from the desktop app, in a new tab in a browser. */
export async function openPhotoSource(url: string): Promise<void> {
  const response = await fetch("/api/photos/open-source", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }),
  });
  if (response.status === 409) window.open(url, "_blank", "noopener,noreferrer");
}

export function cardScanThumbnailUrl(contactId: string, scanId: string) {
  return `${cardScanUrl(contactId, scanId)}/thumbnail`;
}

async function serverMessage(response: Response, fallback: string) {
  const body = await response.json().catch(() => undefined) as { error?: unknown } | undefined;
  return typeof body?.error === "string" && response.status < 500 ? body.error : fallback;
}

export async function fetchCardScans(contactId: string, signal: AbortSignal): Promise<CardScan[]> {
  const response = await fetch(cardScansPath(contactId), { signal });
  if (response.status === 401) throw new Error("UNAUTHENTICATED");
  if (!response.ok) throw new Error("Could not load the card scans.");
  return response.json();
}

/** Uploads a JPEG, PNG, or WebP image of at most 2.5 MB. */
export async function addCardScan(contactId: string, image: Blob): Promise<CardScan> {
  const response = await fetch(cardScansPath(contactId), { method: "POST", headers: { "Content-Type": image.type }, body: image });
  if (response.status === 401) throw new Error("UNAUTHENTICATED");
  if (!response.ok) throw new Error(await serverMessage(response, "Could not save the card scan. Try again."));
  return response.json();
}

export async function deleteCardScan(contactId: string, scanId: string): Promise<void> {
  const response = await fetch(cardScanUrl(contactId, scanId), { method: "DELETE" });
  if (response.status === 401) throw new Error("UNAUTHENTICATED");
  if (!response.ok && response.status !== 404) throw new Error("Could not delete the card scan. Try again.");
}

export async function fetchSettings(): Promise<UserSettings> {
  const res = await fetch("/api/settings");
  if (!res.ok) throw new Error("Failed to fetch settings");
  return res.json();
}

export async function saveSettings(settings: UserSettings): Promise<void> {
  const res = await fetch("/api/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
  if (!res.ok) throw new Error("Failed to save settings");
}

export type LanguageModelProvider = "anthropic" | "openai";

export interface LanguageModelAccount {
  configured: boolean;
  /** The last characters of the saved key, such as "…a1b2". The key itself never leaves the server. */
  keyHint: string | null;
  model: string | null;
}

export interface LanguageModelSettings {
  provider: LanguageModelProvider | null;
  anthropic: LanguageModelAccount;
  openai: LanguageModelAccount;
}

export interface LanguageModelChanges {
  provider?: LanguageModelProvider;
  /** `apiKey: ""` removes the saved key; `model: ""` returns to the provider's default. */
  anthropic?: { apiKey?: string; model?: string };
  openai?: { apiKey?: string; model?: string };
}

export interface LanguageModelOption {
  id: string;
  name: string;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ChatReply {
  provider: LanguageModelProvider;
  model: string;
  text: string;
  truncated: boolean;
}

async function languageModelResponse<T>(response: Response, failureMessage: string): Promise<T> {
  if (response.ok) return response.json();
  const body = await response.json().catch(() => undefined) as { error?: string } | undefined;
  throw new Error(body?.error || failureMessage);
}

export async function fetchLanguageModelSettings(): Promise<LanguageModelSettings> {
  return languageModelResponse(await fetch("/api/llm"), "Could not load the AI model settings.");
}

export async function saveLanguageModelSettings(changes: LanguageModelChanges): Promise<LanguageModelSettings> {
  const response = await fetch("/api/llm", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(changes),
  });
  return languageModelResponse(response, "Could not save the AI model settings.");
}

export async function fetchLanguageModels(provider: LanguageModelProvider): Promise<LanguageModelOption[]> {
  const response = await fetch(`/api/llm/models?provider=${provider}`);
  const body = await languageModelResponse<{ models: LanguageModelOption[] }>(response, "Could not list the models.");
  return body.models;
}

/** Sends the conversation so far to the chosen provider and returns its reply. */
export async function chatWithLanguageModel(messages: ChatTurn[], system?: string, signal?: AbortSignal): Promise<ChatReply> {
  const response = await fetch("/api/llm/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ system, messages }),
    signal,
  });
  return languageModelResponse(response, "The AI model did not answer.");
}

export interface BusinessCardReading {
  /** False when the model saw no business card in the images. */
  isBusinessCard: boolean;
  /** The fields printed on the card, ready to fill in a new contact. Empty fields are left out. */
  contact: ContactChanges;
}

async function base64(blob: Blob): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(",") + 1);
}

/** Asks the chosen AI model to read a business card from one or two images: its front and back. */
export async function readBusinessCard(images: Blob[], signal?: AbortSignal): Promise<BusinessCardReading> {
  const response = await fetch("/api/llm/read-card", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ images: await Promise.all(images.map(base64)) }),
    signal,
  });
  if (response.status === 401) throw new Error("UNAUTHENTICATED");
  return languageModelResponse(response, "The AI model could not read the card.");
}

/** A folder the file picker starts from, such as Downloads or a mounted drive. */
export interface FilePlace {
  name: string;
  path: string;
}

export interface FilePlaces {
  places: FilePlace[];
  drives: FilePlace[];
  /** Where the picker opens the first time: Downloads, or the home folder. */
  start: string | null;
}

export interface FolderEntry {
  kind: "folder" | "pdf" | "image";
  name: string;
  path: string;
  /** Milliseconds since 1970. */
  modified: number;
  size: number;
}

export interface FolderListing {
  path: string;
  /** The folders from the top of the drive or home folder down to this one. */
  crumbs: FilePlace[];
  /** Folders, PDFs, and JPEG, PNG and WebP images; hidden files are left out. */
  entries: FolderEntry[];
  /** True when the folder held more entries than were listed: the newest are kept. */
  truncated: boolean;
}

export async function fetchFilePlaces(): Promise<FilePlaces> {
  return languageModelResponse(await fetch("/api/files/places"), "Could not find your folders.");
}

export async function fetchFolder(path: string, signal?: AbortSignal): Promise<FolderListing> {
  return languageModelResponse(await fetch(`/api/files/list?path=${encodeURIComponent(path)}`, { signal }), "Could not open the folder.");
}

/** The bytes of a PDF or image on this computer, for an <img> source or for reading the card. */
export function fileContentUrl(path: string) {
  return `/api/files/content?path=${encodeURIComponent(path)}`;
}

/** The icon the operating system shows for a folder, `size` pixels on a side. */
export function folderIconUrl(path: string, size: number) {
  return `/api/files/icon?path=${encodeURIComponent(path)}&size=${size}`;
}

/** The operating system's thumbnail of a PDF or image. The modification time makes a changed file a new address. */
export function fileThumbnailUrl(path: string, modified: number) {
  return `/api/files/thumbnail?path=${encodeURIComponent(path)}&modified=${modified}`;
}

/** Reads a PDF or image on this computer as a File, as if it had been picked in the system file dialog. */
export async function openLocalFile(entry: FolderEntry): Promise<File> {
  const response = await fetch(fileContentUrl(entry.path));
  if (!response.ok) await languageModelResponse(response, `Could not open ${entry.name}.`);
  const blob = await response.blob();
  return new File([blob], entry.name, { type: blob.type, lastModified: entry.modified });
}

/** Whether the page is shown in the desktop app, which can open windows of its own, or in a browser. */
export async function fetchAppInfo(): Promise<{ desktop: boolean }> {
  return languageModelResponse(await fetch("/api/app"), "Could not reach Better Contacts.");
}

function filePickerPath(id: string) {
  return `/api/files/picker/${encodeURIComponent(id)}`;
}

/**
 * Starts a file picker session. The desktop app opens the picker window for it (`opened`); in a browser, the page
 * opens it as a popup at {@link filePickerWindowUrl}. `theme` holds the main window's colors and font.
 */
export async function startFilePickerWindow(theme: Record<string, string>): Promise<{ id: string; opened: boolean }> {
  const response = await fetch("/api/files/picker", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ theme }),
  });
  return languageModelResponse(response, "Could not open the file picker.");
}

/** The address of the picker window's page, on the same server as this one. */
export function filePickerWindowUrl(id: string) {
  return `${window.location.pathname}?file-picker=${encodeURIComponent(id)}`;
}

export async function fetchFilePickerSession(id: string): Promise<{ theme: Record<string, string> }> {
  return languageModelResponse(await fetch(filePickerPath(id)), "This file picker has been closed.");
}

export function filePickerOutcomeUrl(id: string) {
  return `${filePickerPath(id)}/outcome`;
}

/** The picker window reports the file chosen, or `null` for Cancel. */
export async function reportFilePicker(id: string, path: string | null): Promise<void> {
  const response = await fetch(filePickerOutcomeUrl(id), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
  if (!response.ok) await languageModelResponse(response, "Could not open the file.");
}

/** The picker window hands over a file chosen with the system dialog. */
export async function uploadToFilePicker(id: string, file: File): Promise<void> {
  const type = file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "application/octet-stream");
  const response = await fetch(`${filePickerPath(id)}/upload`, {
    method: "POST",
    headers: { "Content-Type": type, "X-File-Name": encodeURIComponent(file.name) },
    body: file,
  });
  if (!response.ok) await languageModelResponse(response, `Could not open ${file.name}.`);
}

export type FilePickerOutcome =
  | { status: "picked"; entry: FolderEntry }
  | { status: "uploaded"; name: string }
  | { status: "cancelled" };

/** Waits until the picker window is done: a file chosen, or the picker cancelled or closed. */
export async function waitForFilePicker(id: string, signal?: AbortSignal): Promise<FilePickerOutcome> {
  for (;;) {
    const response = await fetch(filePickerOutcomeUrl(id), { signal });
    // A session that is gone was replaced by a newer picker or has ended.
    if (response.status === 404) return { status: "cancelled" };
    const outcome = await languageModelResponse<FilePickerOutcome | { status: "waiting" }>(response, "Lost touch with the file picker.");
    if (outcome.status !== "waiting") return outcome;
  }
}

/** The file the picker window chose with the system dialog. */
export async function fetchFilePickerUpload(id: string, name: string): Promise<File> {
  const response = await fetch(`${filePickerPath(id)}/upload`);
  if (!response.ok) await languageModelResponse(response, `Could not open ${name}.`);
  const blob = await response.blob();
  return new File([blob], name, { type: blob.type });
}
