export interface Contact {
  id: string;
  displayName: string | null;
  givenName: string | null;
  surname: string | null;
  companyName: string | null;
  jobTitle: string | null;
  emailAddresses: { name: string | null; address: string | null }[];
  businessPhones: string[];
  homePhones: string[];
  mobilePhone: string | null;
}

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
