import { Router } from "express";
import { GraphApiError, graphFetch, graphGet } from "../graph.js";

const extensionName = "com.bettercontacts.settings";

interface UserSettings {
  accentColor: string;
  leftSidebarWidth: number;
  settingsSidebarWidth: number;
}

const defaultSettings: UserSettings = {
  accentColor: "#dfc269",
  leftSidebarWidth: 228,
  settingsSidebarWidth: 280,
};

function settingsFrom(value: unknown): UserSettings {
  const candidate = value as Partial<UserSettings>;
  return {
    accentColor: /^#[0-9a-f]{6}$/i.test(candidate.accentColor ?? "")
      ? candidate.accentColor!
      : defaultSettings.accentColor,
    leftSidebarWidth: clampWidth(candidate.leftSidebarWidth),
    settingsSidebarWidth: clampWidth(candidate.settingsSidebarWidth),
  };
}

function clampWidth(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(440, Math.max(180, Math.round(value)))
    : defaultSettings.leftSidebarWidth;
}

export const settingsRouter = Router();

settingsRouter.get("/", async (_req, res, next) => {
  try {
    const settings = await graphGet<UserSettings>(`/me/extensions/${extensionName}`);
    res.json(settingsFrom(settings));
  } catch (err) {
    if (err instanceof GraphApiError && err.status === 404) {
      res.json(defaultSettings);
      return;
    }
    next(err);
  }
});

settingsRouter.put("/", async (req, res, next) => {
  const settings = settingsFrom(req.body);
  try {
    await graphFetch(`/me/extensions/${extensionName}`, {
      method: "PATCH",
      body: JSON.stringify(settings),
    });
  } catch (err) {
    if (!(err instanceof GraphApiError) || err.status !== 404) {
      next(err);
      return;
    }
    await graphFetch("/me/extensions", {
      method: "POST",
      body: JSON.stringify({
        "@odata.type": "microsoft.graph.openTypeExtension",
        extensionName,
        ...settings,
      }),
    });
  }
  res.json(settings);
});