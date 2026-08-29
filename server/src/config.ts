import "dotenv/config";

function required(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(
      `Missing required environment variable ${name}. Copy server/.env.example to server/.env and fill it in.`,
    );
  }
  return value;
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  clientId: required("AZURE_CLIENT_ID", process.env.AZURE_CLIENT_ID),
  tenantId: required("AZURE_TENANT_ID", process.env.AZURE_TENANT_ID),
  redirectUri: process.env.AZURE_REDIRECT_URI ?? "http://localhost:3000/auth/callback",
  clientAppUrl: process.env.CLIENT_APP_URL ?? "http://localhost:5173",
};

export const graphScopes = [
  "https://graph.microsoft.com/Contacts.ReadWrite",
  "https://graph.microsoft.com/Mail.Read",
  "https://graph.microsoft.com/User.ReadWrite",
];
