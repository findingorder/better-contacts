import { createMicrosoftAuth } from "@finding-order/standard-layout/auth/server";
import type { RequestHandler } from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config, graphScopes } from "./config.js";

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = config.dataDir ?? path.join(serverRoot, "data");

export const applicationAuth = createMicrosoftAuth({
  clientId: config.clientId,
  tenantId: config.tenantId,
  redirectUri: config.redirectUri,
  scopes: graphScopes,
  cachePath: path.join(dataDir, "msal-token-cache.json"),
});

/**
 * `GET /auth/login?account=choose` sends the user to Microsoft's account picker instead of silently reusing the
 * account their browser is already signed in with, so "Use a different account" really offers a different one.
 */
export const accountChooser: RequestHandler = (req, res, next) => {
  if (req.query.account === "choose") {
    const redirect = res.redirect.bind(res) as (url: string) => void;
    res.redirect = ((url: string) => {
      const authorizeUrl = new URL(url);
      authorizeUrl.searchParams.set("prompt", "select_account");
      redirect(authorizeUrl.toString());
    }) as typeof res.redirect;
  }
  next();
};

/**
 * Microsoft returns to the callback with `error` instead of `code` when sign-in is cancelled or refused. Send the
 * user back to the sign-in screen with Microsoft's explanation instead of the library's bare "Missing authorization code".
 */
export const signInFailure: RequestHandler = (req, res, next) => {
  const { error, error_description: description } = req.query;
  if (typeof error !== "string") return next();
  const detail = typeof description === "string" ? description : "";
  console.warn(`Microsoft sign-in failed: ${error}: ${detail}`);
  const message = error === "access_denied" && !/AADSTS/.test(detail)
    ? "Sign-in was cancelled."
    : `Microsoft could not sign you in. ${detail.split(/\r?\n/)[0] || error}`.trim();
  res.redirect(`/?signInError=${encodeURIComponent(message)}`);
};
