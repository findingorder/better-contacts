export interface Contact {
  id: string;
  displayName: string | null;
  givenName: string | null;
  surname: string | null;
  companyName: string | null;
  jobTitle: string | null;
  emailAddresses: ContactEmailAddress[];
  businessPhones: string[];
  homePhones: string[];
  mobilePhone: string | null;
  favorite?: boolean;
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
  tableThemeFamilyId: string;
  tableDensity: "compact" | "comfortable" | "spacious";
  tableRowHeight: number;
  tableHeaderHeight: number;
  tableFontSize: number;
  tableShowRowBorders: boolean;
  tableShowColumnBorders: boolean;
  tableStripedRows: boolean;
  tableUseAccentColor: boolean;
  tableCustomColor: string;
  tableTemperature: "warm" | "cool";
  cardFileDialog: CardFileDialog;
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
