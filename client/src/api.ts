const API_BASE = "http://localhost:3000";

export interface AuthStatus {
  loggedIn: boolean;
  name: string | null;
  username: string | null;
}

export interface Contact {
  id: string;
  displayName: string | null;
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
  settingsSidebarWidth: number;
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  const res = await fetch(`${API_BASE}/auth/status`);
  if (!res.ok) throw new Error("Failed to fetch auth status");
  return res.json();
}

export async function fetchContacts(): Promise<Contact[]> {
  const res = await fetch(`${API_BASE}/api/contacts`);
  if (res.status === 401) throw new Error("UNAUTHENTICATED");
  if (!res.ok) throw new Error("Failed to fetch contacts");
  return res.json();
}

export async function fetchSettings(): Promise<UserSettings> {
  const res = await fetch(`${API_BASE}/api/settings`);
  if (!res.ok) throw new Error("Failed to fetch settings");
  return res.json();
}

export async function saveSettings(settings: UserSettings): Promise<void> {
  const res = await fetch(`${API_BASE}/api/settings`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
  if (!res.ok) throw new Error("Failed to save settings");
}

export function loginUrl(): string {
  return `${API_BASE}/auth/login`;
}
