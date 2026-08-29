import { PublicClientApplication, CryptoProvider, type ICachePlugin, type AccountInfo } from "@azure/msal-node";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config, graphScopes } from "../config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, "..", "..", "data");
fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const cachePath = path.join(dataDir, "msal-token-cache.json");

const cachePlugin: ICachePlugin = {
  async beforeCacheAccess(cacheContext) {
    if (fs.existsSync(cachePath)) {
      cacheContext.tokenCache.deserialize(fs.readFileSync(cachePath, "utf-8"));
    }
  },
  async afterCacheAccess(cacheContext) {
    if (cacheContext.cacheHasChanged) {
      fs.writeFileSync(cachePath, cacheContext.tokenCache.serialize(), { mode: 0o600 });
    }
  },
};

export const msalApp = new PublicClientApplication({
  auth: {
    clientId: config.clientId,
    authority: `https://login.microsoftonline.com/${config.tenantId}`,
  },
  cache: { cachePlugin },
});

export const cryptoProvider = new CryptoProvider();

// Single-user local app: holds the in-flight PKCE verifier between /auth/login and /auth/callback.
let pendingPkceVerifier: string | undefined;

export function setPendingPkceVerifier(verifier: string) {
  pendingPkceVerifier = verifier;
}

export function takePendingPkceVerifier(): string | undefined {
  const v = pendingPkceVerifier;
  pendingPkceVerifier = undefined;
  return v;
}

export async function getActiveAccount(): Promise<AccountInfo | undefined> {
  const accounts = await msalApp.getTokenCache().getAllAccounts();
  return accounts[0];
}

export async function getAccessToken(): Promise<string> {
  const account = await getActiveAccount();
  if (!account) {
    const err = new Error("Not signed in");
    err.name = "AuthRequiredError";
    throw err;
  }
  let result;
  try {
    result = await msalApp.acquireTokenSilent({ account, scopes: graphScopes });
  } catch {
    const err = new Error("Not signed in");
    err.name = "AuthRequiredError";
    throw err;
  }
  if (!result?.accessToken) {
    const err = new Error("Not signed in");
    err.name = "AuthRequiredError";
    throw err;
  }
  return result.accessToken;
}

export async function signOut(): Promise<void> {
  const account = await getActiveAccount();
  if (account) {
    await msalApp.getTokenCache().removeAccount(account);
  }
}
