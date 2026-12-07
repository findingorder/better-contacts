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
}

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
