import { Router } from "express";
import { GraphApiError, graphFetch, graphGet } from "../graph.js";

const extensionName = "com.bettercontacts.settings";

interface UserSettings {
  accentColor: string;
  leftSidebarWidth: number;
  tableThemeFamilyId: string;
  tableDensity: "compact" | "comfortable" | "spacious";
  tableRowHeight: number;
  tableHeaderHeight: number;
  tableFontSize: number;
  tableShowRowBorders: boolean;
  tableShowColumnBorders: boolean;
  tableStripedRows: boolean;
  tableUseAccentColor: boolean;
  tableCustomColor: string;
  tableTemperature: "warm" | "cool";
}

const defaultSettings: UserSettings = {
  accentColor: "#dfc269",
  leftSidebarWidth: 228,
  tableThemeFamilyId: "quartz",
  tableDensity: "compact",
  tableRowHeight: 34,
  tableHeaderHeight: 32,
  tableFontSize: 13,
  tableShowRowBorders: true,
  tableShowColumnBorders: false,
  tableStripedRows: false,
  tableUseAccentColor: false,
  tableCustomColor: "#a88952",
  tableTemperature: "warm",
};

function settingsFrom(value: unknown): UserSettings {
  const candidate = value as Partial<UserSettings>;
  return {
    accentColor: /^#[0-9a-f]{6}$/i.test(candidate.accentColor ?? "")
      ? candidate.accentColor!
      : defaultSettings.accentColor,
    leftSidebarWidth: clampWidth(candidate.leftSidebarWidth),
    tableThemeFamilyId: ["quartz", "balham", "material", "alpine"].includes(candidate.tableThemeFamilyId ?? "") ? candidate.tableThemeFamilyId! : defaultSettings.tableThemeFamilyId,
    tableDensity: ["compact", "comfortable", "spacious"].includes(candidate.tableDensity ?? "") ? candidate.tableDensity! : defaultSettings.tableDensity,
    tableRowHeight: clampNumber(candidate.tableRowHeight, 24, 64, defaultSettings.tableRowHeight),
    tableHeaderHeight: clampNumber(candidate.tableHeaderHeight, 24, 64, defaultSettings.tableHeaderHeight),
    tableFontSize: clampNumber(candidate.tableFontSize, 10, 20, defaultSettings.tableFontSize),
    tableShowRowBorders: booleanFrom(candidate.tableShowRowBorders, defaultSettings.tableShowRowBorders),
    tableShowColumnBorders: booleanFrom(candidate.tableShowColumnBorders, defaultSettings.tableShowColumnBorders),
    tableStripedRows: booleanFrom(candidate.tableStripedRows, defaultSettings.tableStripedRows),
    tableUseAccentColor: booleanFrom(candidate.tableUseAccentColor, defaultSettings.tableUseAccentColor),
    tableCustomColor: /^#[0-9a-f]{6}$/i.test(candidate.tableCustomColor ?? "") ? candidate.tableCustomColor! : defaultSettings.tableCustomColor,
    tableTemperature: ["warm", "cool"].includes(candidate.tableTemperature ?? "")
      ? candidate.tableTemperature!
      : candidate.tableThemeFamilyId === "alpine" ? "cool" : "warm",
  };
}

function clampNumber(value: unknown, minimum: number, maximum: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(maximum, Math.max(minimum, Math.round(value))) : fallback;
}

function booleanFrom(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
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
