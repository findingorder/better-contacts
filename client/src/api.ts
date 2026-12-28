import type { InternationalPhoneFormat, UsPhoneFormat } from "./phoneNumbers";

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
  /** Postal addresses, for the street address on the contact's card. */
  homeAddress?: ContactAddress | null;
  businessAddress?: ContactAddress | null;
  otherAddress?: ContactAddress | null;
  /** The notes, which the search box looks in. */
  personalNotes?: string | null;
  favorite?: boolean;
  /** The first of the contact's business card scans (the front), whose thumbnail the card view shows. */
  cardScanId?: string | null;
  /** Changed when an image is saved here, so avatars load the new one instead of the one the window kept. */
  photoVersion?: number;
  /** When Outlook last changed the contact, saving an image included: tells a new image from the one the window kept. */
  lastModifiedDateTime?: string | null;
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
  /** The contact's LinkedIn profile address, kept by this app (Outlook has no field for it); "" for none. */
  linkedIn?: string | null;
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
  phoneFormatUs: UsPhoneFormat;
  phoneFormatInternational: InternationalPhoneFormat;
  photoLookupGravatar: boolean;
  photoLookupGitHub: boolean;
  photoLookupWikipedia: boolean;
  photoLookupLogo: boolean;
  photoLookupAi: boolean;
  /** The contact view last open, opened again at the next start. */
  contactView: "list" | "cards";
  /** The user's own wording of Ask {agent} to Find Image, with placeholders; empty for the default. */
  findImagePrompt: string;
  /** The fields shown on each card in the card view: their ids in cardFields.ts, joined by commas. */
  cardFields: string;
}

/** How New Contact from Card chooses a file: the app's own picker with thumbnails, or the system file dialog. */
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

/**
 * Where the contact's image loads from. The address changes when the image does, so the window shows the new one rather
 * than one it kept: on an image saved here, and on any change Outlook records, which survives reloading the page.
 */
export function contactPhotoUrl(contact: Pick<Contact, "id" | "photoVersion" | "lastModifiedDateTime">) {
  const version = contact.photoVersion ?? contact.lastModifiedDateTime ?? "0";
  return `/api/contacts/${encodeURIComponent(contact.id)}/photo?v=${encodeURIComponent(String(version))}`;
}

/**
 * How an image can be found for a contact without one, in the order tried: a person's own image on Gravatar or
 * GitHub, then their company's logo from its website. `ai` lets Find Image ask the AI agent for a company's website
 * when the contact has none; it costs the person, so it is never used by the automatic lookup on a new contact.
 */
export type PhotoSource = "gravatar" | "github" | "wikipedia" | "logo" | "ai";
const personSources = ["gravatar", "github"] as const;

export const photoSourceNames: Record<PhotoSource, string> = { gravatar: "Gravatar", github: "GitHub", wikipedia: "Wikipedia", logo: "the company’s website", ai: "the AI agent" };

/**
 * A square to save from an image, as fractions of its stage: the image centered in a square a little wider than its
 * longer side, so a square can take in all of a wide logo, or any part of it.
 */
export interface PhotoCrop {
  x: number;
  y: number;
  size: number;
}

export interface FoundPhoto {
  image: Blob;
  /** Where it was found: "web" by the AI agent's web search, "file" a picture the user chose. */
  source: "gravatar" | "github" | "wikipedia" | "web" | "logo" | "linkedin" | "file";
  /** For an image found on the web: whether it is of the person or their company's logo. */
  kind?: "person" | "logo";
  /** For an image the AI agent looked at: why it chose it. */
  note?: string;
  /** The AI agent's first choice among those it found. */
  aiPick?: boolean;
  /** The contact's own image as saved, opened to adjust its cropping. */
  current?: boolean;
  /** The public page the image belongs to, to check whose it is. */
  page: string;
  /** The email address or company domain it was found for, or the file's name. */
  foundFor: string;
  /** For an image that is not square: the part to save, which the user can change. */
  crop?: PhotoCrop;
  /** For a company logo taken from another contact at the same company: that contact's name. */
  fromContact?: string;
  /** For a logo the AI agent drew: what the drawing is, such as "Icon". */
  drawn?: string;
  /** What shows through a transparent image: white, or dark for a light logo. */
  background?: string;
  /** Whether the image has see-through parts, so it can be saved with them. */
  hasTransparency?: boolean;
  /** Save it as a PNG with its see-through parts kept, rather than filled with the background. */
  transparent?: boolean;
  /** For an image with no see-through parts: a copy with its plain background taken out, used when transparent. */
  cutout?: Blob;
  /** Saved with its background carried out to the edges of the circle, instead of a plain fill. */
  extend?: boolean;
  /** For `extend`: the image's whole stage, with the room around it, and any blank bars along its edges, filled. */
  extended?: Blob;
}

/** What a company logo is looked up from. */
export interface PhotoCompany {
  name: string | null | undefined;
  website?: string | null;
}

/**
 * The first image found for a new contact, without the AI agent, since this runs on its own as the form is filled in:
 * Gravatar or GitHub, then Wikipedia when the entry names the company, then the company's logo (a coworker's saved
 * one first). Find Image instead gathers every choice from every source.
 */
export async function findContactPhoto(emails: readonly string[], sources: readonly PhotoSource[], options: {
  company?: PhotoCompany;
  /** The person's full name, for Wikipedia. */
  person?: string;
  /** Other contacts at the same company, whose saved company logo is tried before looking it up anywhere else. */
  colleagues?: readonly Contact[];
  signal?: AbortSignal;
} = {}): Promise<FoundPhoto | null> {
  const { company, person, colleagues = [], signal } = options;
  const [ownPhoto] = await lookUpPeople(emails, sources, signal);
  if (ownPhoto) return ownPhoto;
  if (sources.includes("wikipedia") && person) {
    const notable = await lookUpWikipedia(person, company?.name ?? "", true, signal);
    if (notable) return notable;
  }
  if (!sources.includes("logo") || !company?.name?.trim()) return null;
  return await colleagueLogo(colleagues, signal) ?? await lookUpLogo(company, emails, false, signal);
}

/** The images found for the contact's email addresses on Gravatar and GitHub: one per address at most. */
export async function lookUpPeople(emails: readonly string[], sources: readonly PhotoSource[], signal?: AbortSignal): Promise<FoundPhoto[]> {
  const people = personSources.filter((source) => sources.includes(source));
  const addresses = [...new Set(emails.map((email) => email.trim().toLowerCase()).filter((email) => email.includes("@")))];
  if (!people.length) return [];
  const found = await Promise.all(addresses.map(async (email): Promise<FoundPhoto | null> => {
    const response = await fetch(`/api/photos/lookup?${new URLSearchParams({ email, sources: people.join(",") })}`, { signal });
    if (!response.ok) return null;
    const source = response.headers.get("X-Photo-Source");
    if (source !== "gravatar" && source !== "github") return null;
    return { image: await response.blob(), source, page: response.headers.get("X-Photo-Page") ?? "", foundFor: email };
  }));
  return found.filter((photo): photo is FoundPhoto => photo !== null);
}

/**
 * The image of a notable person with this name on Wikipedia. `strict` takes only a person whose entry names the
 * company; otherwise the only person with the name will do, for the user to check against the article.
 */
export async function lookUpWikipedia(name: string, company: string, strict: boolean, signal?: AbortSignal): Promise<FoundPhoto | null> {
  if (name.trim().split(/\s+/).length < 2) return null;
  const query = new URLSearchParams({ name, company });
  if (strict) query.set("strict", "1");
  const response = await fetch(`/api/photos/notable?${query}`, { signal });
  if (!response.ok) return null;
  return { image: await response.blob(), source: "wikipedia", page: response.headers.get("X-Photo-Page") ?? "", foundFor: name };
}

/** The company's logo from its website, the built-in company list, or a local update, or with `allowAi` the AI agent. */
export async function lookUpLogo(company: PhotoCompany, emails: readonly string[], allowAi: boolean, signal?: AbortSignal): Promise<FoundPhoto | null> {
  const companyName = company.name?.trim();
  if (!companyName) return null;
  const addresses = emails.map((email) => email.trim().toLowerCase()).filter((email) => email.includes("@"));
  const query = new URLSearchParams({ domains: [company.website ?? "", ...addresses].filter(Boolean).join(","), company: companyName });
  if (allowAi) query.set("ai", "1");
  const response = await fetch(`/api/photos/logo?${query}`, { signal });
  if (!response.ok) return null;
  return {
    image: await response.blob(), source: "logo",
    page: response.headers.get("X-Photo-Page") ?? "", foundFor: response.headers.get("X-Photo-For") ?? companyName,
  };
}

/**
 * The AI agent's search of the web for an image of the person or their company's logo: every image it found and then
 * judged to be right, best first. Needs a Claude model.
 */
export async function searchWeb(kind: "person" | "logo", about: { name?: string; company?: string; title?: string; domain?: string },
  signal?: AbortSignal): Promise<FoundPhoto[]> {
  const query = new URLSearchParams({ kind, name: about.name ?? "", company: about.company ?? "", title: about.title ?? "", domain: about.domain ?? "" });
  const response = await fetch(`/api/photos/web?${query}`, { signal });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(await serverMessage(response, "The web search did not work. Try again."));
  const body = await response.json() as { photos?: Array<{ image: string; type: string; page: string; reason?: string }>; for?: string };
  return (body.photos ?? []).map((photo, index) => ({
    image: new Blob([Uint8Array.from(atob(photo.image), (char) => char.charCodeAt(0))], { type: photo.type }),
    source: "web", kind, page: photo.page, foundFor: body.for ?? "", note: photo.reason || undefined, aiPick: index === 0,
  }));
}

/**
 * Every image that could be the company's logo: from its own website (each large icon, the picture it gives for
 * sharing, and the official logo the directory names), or from a search of Wikimedia Commons.
 */
export async function lookUpLogos(from: "site" | "commons", company: PhotoCompany, emails: readonly string[], signal?: AbortSignal): Promise<FoundPhoto[]> {
  const companyName = company.name?.trim();
  if (!companyName) return [];
  const addresses = emails.map((email) => email.trim().toLowerCase()).filter((email) => email.includes("@"));
  const query = new URLSearchParams({ from, domains: [company.website ?? "", ...addresses].filter(Boolean).join(","), company: companyName });
  const response = await fetch(`/api/photos/logos?${query}`, { signal });
  if (!response.ok) throw new Error(await serverMessage(response, "The logo search did not work."));
  const body = await response.json() as { photos?: Array<{ image: string; type: string; page: string; for?: string }> };
  return (body.photos ?? []).map((photo) => ({
    image: new Blob([Uint8Array.from(atob(photo.image), (char) => char.charCodeAt(0))], { type: photo.type }),
    source: "logo", kind: "logo", page: photo.page, foundFor: photo.for || companyName,
  }));
}

/** Whether the system clipboard holds an image, for Paste Image. Read by the app's own server, on this computer. */
export async function clipboardHasImage(signal?: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch("/api/clipboard/image?check=1", { signal });
    return response.status === 204;
  } catch {
    return false;
  }
}

/** The image on the system clipboard, as a PNG. */
export async function clipboardImage(): Promise<Blob> {
  const response = await fetch("/api/clipboard/image");
  if (!response.ok) throw new Error(await serverMessage(response, "The clipboard has no image."));
  return response.blob();
}

/** Puts an image on the system clipboard, through the server, as the browser may not write images there. */
export async function copyImageToClipboard(image: Blob): Promise<void> {
  const response = await fetch("/api/clipboard/image", { method: "POST", headers: { "Content-Type": image.type || "application/octet-stream" }, body: image });
  if (!response.ok) throw new Error(await serverMessage(response, "Could not copy the image to the clipboard."));
}

/** A company's name reduced for comparing: case, punctuation, a leading "The" and legal forms such as "Inc." ignored. */
export function companyKey(name: string | null | undefined) {
  const words = (name ?? "").toLowerCase().replace(/\./g, "").replace(/[^\p{L}\p{N}&]+/gu, " ").trim().split(" ").filter(Boolean);
  if (words[0] === "the") words.shift();
  const legal = new Set(["inc", "incorporated", "corp", "corporation", "co", "company", "ltd", "limited", "plc", "llc", "llp", "lp", "sa", "ag", "nv", "se", "gmbh", "bv", "pty", "group", "holdings"]);
  while (words.length > 1 && legal.has(words[words.length - 1])) words.pop();
  return words.join(" ");
}

/** Other contacts at the same company as this one, most recently given an image first. */
export function colleaguesOf(contacts: readonly Contact[], companyName: string | null | undefined, exceptId?: string) {
  const key = companyKey(companyName);
  if (!key) return [];
  return contacts.filter((contact) => contact.id !== exceptId && companyKey(contact.companyName) === key)
    .sort((a, b) => (b.photoVersion ?? 0) - (a.photoVersion ?? 0));
}

/**
 * The company logo saved on another contact at the same company. Only an image saved here as a company logo is taken:
 * any other image may be that person's own face.
 */
export async function colleagueLogo(colleagues: readonly Contact[], signal?: AbortSignal): Promise<FoundPhoto | null> {
  const candidates = colleagues.slice(0, 12);
  const origins = await Promise.all(candidates.map((contact) => fetchPhotoOrigin(contact.id, signal).catch(() => ({}) as Partial<PhotoOrigin>)));
  for (const [index, origin] of origins.entries()) {
    if (origin.source !== "logo" || !origin.domain) continue;
    const contact = candidates[index];
    const response = await fetch(contactPhotoUrl(contact), { signal });
    if (!response.ok) continue;
    const name = contact.displayName?.trim() || [contact.givenName, contact.surname].filter(Boolean).join(" ") || "another contact";
    return { image: await response.blob(), source: "logo", page: "", foundFor: origin.domain, fromContact: name };
  }
  return null;
}

/** Logos the AI agent drew from what it found on the web, as PNG images to choose from, and the company's domain. */
export async function drawLogos(company: string, domain: string, signal?: AbortSignal): Promise<FoundPhoto[]> {
  const response = await fetch(`/api/photos/drawn-logos?${new URLSearchParams({ company, domain })}`, { signal });
  if (!response.ok) throw new Error(await serverMessage(response, "The AI agent could not draw the logo. Try again."));
  const body = await response.json() as { logos?: Array<{ label?: string; svg?: string }>; domain?: string };
  const photos: FoundPhoto[] = [];
  for (const logo of body.logos ?? []) {
    if (!logo.svg) continue;
    try {
      photos.push({ image: await svgToPng(logo.svg), source: "logo", page: "", foundFor: body.domain || company, drawn: logo.label || "Logo" });
    } catch {
      // A drawing that does not render is left out.
    }
  }
  return photos;
}

/** A drawing rendered as a PNG, 1024 pixels on its longer side, so it can be cropped and saved like any image. */
async function svgToPng(svg: string): Promise<Blob> {
  const source = svg.includes("xmlns=") ? svg : svg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
  // Parsed as data, never run; shown only as an image, where SVG cannot run scripts.
  const root = new DOMParser().parseFromString(source, "image/svg+xml").documentElement;
  if (root.nodeName !== "svg") throw new Error("Not an SVG drawing.");
  const box = root.getAttribute("viewBox")?.split(/[\s,]+/).map(Number);
  const naturalWidth = box?.[2] || parseFloat(root.getAttribute("width") ?? "") || 512;
  const naturalHeight = box?.[3] || parseFloat(root.getAttribute("height") ?? "") || 512;
  const scale = 1024 / Math.max(naturalWidth, naturalHeight);
  const width = Math.max(1, Math.round(naturalWidth * scale));
  const height = Math.max(1, Math.round(naturalHeight * scale));
  root.setAttribute("width", String(width));
  root.setAttribute("height", String(height));
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(root)], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not draw the logo.");
    context.drawImage(image, 0, 0, width, height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("Could not draw the logo.");
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Whether there is anything to look an image up from. */
export function canLookUpPhoto(emails: readonly string[], sources: readonly PhotoSource[], company?: PhotoCompany, person?: string) {
  const hasPersonSource = personSources.some((source) => sources.includes(source));
  const hasName = (person?.trim().split(/\s+/).length ?? 0) >= 2;
  return (hasPersonSource && emails.some((email) => email.includes("@"))) || (sources.includes("logo") && Boolean(company?.name?.trim()))
    || (hasName && (sources.includes("wikipedia") || sources.includes("ai")));
}

/** Where a saved image came from: recorded with it, so Find a Different Image can pass over the same one. */
export interface PhotoOrigin {
  /** "placeholder": the contact's initial, saved in place of a removed image. "linkedin": the picture on the
   * contact's LinkedIn profile, given to a contact that showed only its initial. */
  source: "gravatar" | "github" | "wikipedia" | "web" | "logo" | "linkedin" | "file" | "placeholder";
  /** For a logo, the company domain it is the logo of. */
  domain?: string;
  /** Whether the image it was cut from is kept in OneDrive, for Adjust Cropping. */
  original?: boolean;
  /** How it was cut from that original. */
  settings?: ImageSettings;
}

/** How a saved image was cut from its original. */
export interface ImageSettings {
  crop?: PhotoCrop;
  /** The room around the image on the stage the crop was made on; crops kept without one used the earlier margin. */
  margin?: number;
  transparent?: boolean;
  extend?: boolean;
  background?: string;
}

export function photoOrigin(photo: FoundPhoto): PhotoOrigin {
  const isLogo = photo.source === "logo" || (photo.source === "web" && photo.kind === "logo");
  if (!isLogo) return { source: photo.source };
  // A drawn logo may be for a company whose website is not known; then there is no domain to record.
  const isDomain = /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(photo.foundFor);
  return { source: "logo", domain: isDomain ? photo.foundFor : undefined };
}

export async function saveContactPhoto(contactId: string, image: Blob, origin: PhotoOrigin): Promise<void> {
  const query = new URLSearchParams({ source: origin.source, domain: origin.domain ?? "" });
  const response = await fetch(`/api/contacts/${encodeURIComponent(contactId)}/photo?${query}`, {
    method: "PUT", headers: { "Content-Type": image.type }, body: image,
  });
  if (response.status === 401) throw new Error("UNAUTHENTICATED");
  if (!response.ok) throw new Error(await serverMessage(response, "Could not save the image. Try again."));
}

/**
 * Removes the contact's image. Outlook does not let apps remove one, only replace it, so when it refuses, the
 * contact's initial from `placeholder` is saved in its place: Outlook and phones show that, and this app its own initial.
 */
/** The contact's image as saved in Outlook, to adjust its cropping. */
export async function fetchContactImage(contact: Contact): Promise<Blob> {
  const response = await fetch(contactPhotoUrl(contact));
  if (response.status === 401) throw new Error("UNAUTHENTICATED");
  if (!response.ok) throw new Error(await serverMessage(response, "Could not load the contact’s image. Try again."));
  return response.blob();
}

export async function deleteContactPhoto(contactId: string, placeholder: () => Promise<Blob>): Promise<void> {
  const response = await fetch(`/api/contacts/${encodeURIComponent(contactId)}/photo`, { method: "DELETE" });
  if (response.status === 401) throw new Error("UNAUTHENTICATED");
  if (response.status === 409) { await saveContactPhoto(contactId, await placeholder(), { source: "placeholder" }); return; }
  if (!response.ok) throw new Error(await serverMessage(response, "Could not delete the image. Try again."));
}

/** Gives a contact that shows only its initial the picture on its LinkedIn profile, saved as any other image is.
 * `when` is "saved" just after its LinkedIn address was saved, "opened" when the contact is opened. Whether it did. */
export async function applyLinkedInPicture(contactId: string, when: "saved" | "opened"): Promise<boolean> {
  const response = await fetch(`/api/contacts/${encodeURIComponent(contactId)}/photo/linkedin?when=${when}`, { method: "POST" });
  if (!response.ok) return false;
  const body = await response.json() as { saved?: unknown };
  return body.saved === true;
}

/** Where the contact's image came from, when it was saved here. */
export async function fetchPhotoOrigin(contactId: string, signal?: AbortSignal): Promise<Partial<PhotoOrigin>> {
  const response = await fetch(`/api/contacts/${encodeURIComponent(contactId)}/photo/source`, { signal });
  if (!response.ok) return {};
  const body = await response.json() as { source?: unknown; domain?: unknown; original?: unknown; settings?: unknown };
  const source = ["gravatar", "github", "wikipedia", "web", "logo", "linkedin", "file", "placeholder"].find((name) => name === body.source) as PhotoOrigin["source"] | undefined;
  const settings = body.settings && typeof body.settings === "object" ? body.settings as ImageSettings : undefined;
  return { source, domain: typeof body.domain === "string" && body.domain ? body.domain : undefined, original: body.original === true, settings };
}

/**
 * Keeps the image a contact's saved image was cut from in the app's OneDrive folder, with how it was cut, so Adjust
 * Cropping can start from it later.
 */
export async function saveContactOriginal(contactId: string, image: Blob, settings: ImageSettings): Promise<void> {
  const query = new URLSearchParams({ settings: JSON.stringify(settings) });
  const response = await fetch(`/api/contacts/${encodeURIComponent(contactId)}/photo/original?${query}`, {
    method: "PUT", headers: { "Content-Type": image.type || "application/octet-stream" }, body: image,
  });
  if (response.status === 401) throw new Error("UNAUTHENTICATED");
  if (!response.ok) throw new Error(await serverMessage(response, "Could not keep the original image."));
}

/** The image a contact's saved image was cut from, kept in OneDrive. */
export async function fetchContactOriginal(contactId: string): Promise<Blob> {
  const response = await fetch(`/api/contacts/${encodeURIComponent(contactId)}/photo/original`);
  if (response.status === 401) throw new Error("UNAUTHENTICATED");
  if (!response.ok) throw new Error(await serverMessage(response, "Could not load the original image from OneDrive."));
  return response.blob();
}

/** The icon kept for the contact's website, or undefined when none is kept. */
export async function fetchWebsiteIcon(contactId: string, signal?: AbortSignal): Promise<Blob | undefined> {
  const response = await fetch(`/api/contacts/${encodeURIComponent(contactId)}/website-icon`, { signal, cache: "no-store" });
  if (response.status === 401) throw new Error("UNAUTHENTICATED");
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(await serverMessage(response, "Could not load the website's icon."));
  return response.blob();
}

/**
 * The kept website icon made ready to use as the contact's image: one smaller than 128 × 128 is redrawn by the AI
 * agent at that size, with smooth edges. May take a while, and costs a request to the AI agent.
 */
export async function websiteIconImage(contactId: string): Promise<Blob> {
  const response = await fetch(`/api/contacts/${encodeURIComponent(contactId)}/website-icon/image`, { method: "POST" });
  if (response.status === 401) throw new Error("UNAUTHENTICATED");
  if (!response.ok) throw new Error(await serverMessage(response, "Could not prepare the website's icon."));
  return response.blob();
}

/** Fetches the icon of the contact's website as saved, and keeps it in OneDrive; whether the contact now has one. */
export async function refreshWebsiteIcon(contactId: string): Promise<boolean> {
  const response = await fetch(`/api/contacts/${encodeURIComponent(contactId)}/website-icon`, { method: "POST" });
  if (response.status === 401) throw new Error("UNAUTHENTICATED");
  if (!response.ok) throw new Error(await serverMessage(response, "Could not fetch the website's icon."));
  return ((await response.json()) as { icon?: boolean }).icon === true;
}

/** Opens a found image's page: in the default browser from the desktop app, in a new tab in a browser. */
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
  /** Images attached to a user message: JPEG, PNG, or WebP, base64-encoded. */
  images?: { media_type: string; data: string }[];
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
  return languageModelResponse(await fetch("/api/llm"), "Could not load the AI agent settings.");
}

export async function saveLanguageModelSettings(changes: LanguageModelChanges): Promise<LanguageModelSettings> {
  const response = await fetch("/api/llm", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(changes),
  });
  return languageModelResponse(response, "Could not save the AI agent settings.");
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
  return languageModelResponse(response, "The AI agent did not answer.");
}

/**
 * Sends the conversation so far and receives the reply as it is written: `onText` gets each piece. Resolves when the
 * reply is complete, with whether it was cut short by the length limit.
 */
/**
 * Sends a conversation to the AI agent and passes on its reply as it is written. `onActivity` is told of each lookup
 * the agent makes in the user's contacts, such as "Searched contacts where givenName equals “mark”: 7 found".
 * `onContactChanged` and `onContactCreated` are told of each contact it changes or creates.
 */
export async function streamChat(messages: ChatTurn[], system: string, signal: AbortSignal, onText: (text: string) => void,
  onActivity?: (activity: string) => void, onImages?: (images: WebImage[]) => void,
  onContactChanged?: (contactId: string) => void, onContactCreated?: (contact: ContactDetails) => void): Promise<{ truncated: boolean }> {
  const response = await fetch("/api/llm/chat/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ system, messages }),
    signal,
  });
  if (!response.ok || !response.body) {
    const body = await response.json().catch(() => undefined) as { error?: string } | undefined;
    throw new Error(body?.error || "The AI agent did not answer.");
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    pending += value;
    let end: number;
    while ((end = pending.indexOf("\n")) >= 0) {
      const line = pending.slice(0, end).trim();
      pending = pending.slice(end + 1);
      if (!line) continue;
      const event = JSON.parse(line) as { text?: string; activity?: string; images?: WebImage[]; contactChanged?: string; contactCreated?: ContactDetails; done?: boolean; truncated?: boolean; error?: string };
      if (event.error) throw new Error(event.error);
      if (event.text) onText(event.text);
      if (event.activity) onActivity?.(event.activity);
      if (event.images) onImages?.(event.images);
      if (event.contactChanged) onContactChanged?.(event.contactChanged);
      if (event.contactCreated) onContactCreated?.(event.contactCreated);
      if (event.done) return { truncated: event.truncated === true };
    }
  }
  throw new Error("The AI agent stopped answering before it finished.");
}

/** An image the AI agent found on the web, downloaded by the server, to show in its reply. */
export interface WebImage {
  /** The image's media type, and its bytes as base64. */
  type: string;
  data: string;
  /** The page it was found on. */
  page: string;
  caption: string;
}

/** Opens a web address: in the default browser from the desktop app, in a new tab in a browser. */
export const openWebAddress = openPhotoSource;

export interface BusinessCardReading {
  /** False when the model saw no business card in the images. */
  isBusinessCard: boolean;
  /** The fields printed on the card, ready to fill in a new contact. Empty fields are left out. */
  contact: ContactChanges;
}

export async function base64(blob: Blob): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(",") + 1);
}

/** Asks the chosen AI agent to read a business card from one or two images: its front and back. */
export async function readBusinessCard(images: Blob[], signal?: AbortSignal): Promise<BusinessCardReading> {
  const response = await fetch("/api/llm/read-card", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ images: await Promise.all(images.map(base64)) }),
    signal,
  });
  if (response.status === 401) throw new Error("UNAUTHENTICATED");
  return languageModelResponse(response, "The AI agent could not read the card.");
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
export async function fetchAppInfo(): Promise<{ desktop: boolean; version: string }> {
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
