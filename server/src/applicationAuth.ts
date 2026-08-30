import { createMicrosoftAuthWithSetup } from "@finding-order/standard-layout/auth/server";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config, graphScopes } from "./config.js";

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const applicationAuth = createMicrosoftAuthWithSetup({
  applicationName: "Better Contacts",
  configPath: config.authConfigPath ?? path.join(serverRoot, "data", "microsoft-auth-config.json"),
  defaultRedirectUri: config.redirectUri,
  initialConfig: {
    clientId: config.clientId,
    tenantId: config.tenantId,
    redirectUri: config.redirectUri,
  },
  scopes: graphScopes,
});
