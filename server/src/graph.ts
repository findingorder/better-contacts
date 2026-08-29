import { getAccessToken } from "./auth/msalClient.js";

const GRAPH_BASE = "https://graph.microsoft.com/v1.0";

export async function graphFetch(pathAndQuery: string, init: RequestInit = {}): Promise<Response> {
  const token = await getAccessToken();
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(`${GRAPH_BASE}${pathAndQuery}`, { ...init, headers });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Graph API error ${res.status} ${res.statusText}: ${text}`);
  }
  return res;
}

export async function graphGet<T>(pathAndQuery: string): Promise<T> {
  const res = await graphFetch(pathAndQuery);
  return (await res.json()) as T;
}
