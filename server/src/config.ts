import dotenv from "dotenv";
import { fileURLToPath } from "node:url";

dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)) });

export const config = {
  port: Number(process.env.PORT ?? 3000),
  clientId: process.env.AZURE_CLIENT_ID,
  tenantId: process.env.AZURE_TENANT_ID,
  redirectUri: process.env.AZURE_REDIRECT_URI ?? "http://localhost:3000/auth/callback",
  authConfigPath: process.env.AUTH_CONFIG_PATH,
};

export const graphScopes = [
  "https://graph.microsoft.com/Contacts.ReadWrite",
  "https://graph.microsoft.com/Mail.Read",
  "https://graph.microsoft.com/User.ReadWrite",
];
