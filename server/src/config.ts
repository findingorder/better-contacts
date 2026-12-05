import dotenv from "dotenv";
import { fileURLToPath } from "node:url";

dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)), quiet: true });

/**
 * Better Contacts' own Microsoft Entra app registration. Users never see or enter this: it identifies the
 * application to Microsoft, the way every desktop mail or calendar client ships its own ID. The registration must:
 *   - accept accounts in any organizational directory and personal Microsoft accounts (multi-tenant + MSA),
 *   - list `http://localhost` under "Mobile and desktop applications" (Entra then accepts any loopback port),
 *   - allow public client flows, with no client secret.
 */
const betterContactsClientId = "425356f9-aa68-4a92-aacb-b768fee3a8b9";

const port = Number(process.env.PORT ?? 3000);

export const config = {
  port,
  /** Overrides are for development and managed deployments only. */
  clientId: process.env.AZURE_CLIENT_ID || betterContactsClientId,
  /** `common` lets anyone sign in with a work, school, or personal Microsoft account. */
  tenantId: process.env.AZURE_TENANT_ID || "common",
  redirectUri: `http://localhost:${port}/auth/callback`,
  dataDir: process.env.BETTER_CONTACTS_DATA_DIR,
};

export const graphScopes = [
  "https://graph.microsoft.com/Contacts.ReadWrite",
  "https://graph.microsoft.com/Mail.Read",
  "https://graph.microsoft.com/User.ReadWrite",
];
