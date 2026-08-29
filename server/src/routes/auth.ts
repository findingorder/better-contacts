import { Router } from "express";
import { config, graphScopes } from "../config.js";
import { cryptoProvider, getActiveAccount, msalApp, setPendingPkceVerifier, signOut, takePendingPkceVerifier } from "../auth/msalClient.js";

export const authRouter = Router();

authRouter.get("/login", async (_req, res, next) => {
  try {
    const { verifier, challenge } = await cryptoProvider.generatePkceCodes();
    setPendingPkceVerifier(verifier);
    const authUrl = await msalApp.getAuthCodeUrl({
      scopes: graphScopes,
      redirectUri: config.redirectUri,
      codeChallenge: challenge,
      codeChallengeMethod: "S256",
    });
    res.redirect(authUrl);
  } catch (err) {
    next(err);
  }
});

authRouter.get("/callback", async (req, res, next) => {
  try {
    const code = req.query.code;
    if (typeof code !== "string") {
      res.status(400).send("Missing authorization code");
      return;
    }
    const verifier = takePendingPkceVerifier();
    if (!verifier) {
      res.status(400).send("Login session expired, please try signing in again");
      return;
    }
    await msalApp.acquireTokenByCode({
      code,
      scopes: graphScopes,
      redirectUri: config.redirectUri,
      codeVerifier: verifier,
    });
    res.redirect(config.clientAppUrl);
  } catch (err) {
    next(err);
  }
});

authRouter.get("/status", async (_req, res, next) => {
  try {
    const account = await getActiveAccount();
    res.json({
      loggedIn: !!account,
      name: account?.name ?? null,
      username: account?.username ?? null,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post("/logout", async (_req, res, next) => {
  try {
    await signOut();
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
