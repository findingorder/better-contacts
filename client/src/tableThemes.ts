import {
  themeAlpine,
  themeBalham,
  themeMaterial,
  themeQuartz,
  type ThemeDefaultParams,
} from "ag-grid-community";
import type { ThemeMode } from "@finding-order/standard-layout";

export type TableBaseThemeId = "quartz" | "balham" | "material" | "alpine";
export type TableDensity = "compact" | "comfortable" | "spacious";
export type TableTemperature = "warm" | "cool";

export interface FOTableThemeVariant {
  params: Partial<ThemeDefaultParams>;
}

export interface FOTableThemeFamily {
  id: string;
  name: string;
  description: string;
  base: TableBaseThemeId;
  defaultColor?: string;
  defaultTemperature?: TableTemperature;
  light: FOTableThemeVariant;
  dark: FOTableThemeVariant;
}

export interface FOTableOverrides {
  density: TableDensity;
  rowHeight: number;
  headerHeight: number;
  showRowBorders: boolean;
  showColumnBorders: boolean;
  stripedRows: boolean;
  useAccentColor: boolean;
  customColor: string;
  temperature: TableTemperature;
}

export interface FOTablePreferences {
  themeFamilyId: string;
  overrides: FOTableOverrides;
}

const standardLight = {
  backgroundColor: "#ffffff", foregroundColor: "#3b3b3b", borderColor: "#d7dade",
  headerBackgroundColor: "#f3f3f3", headerTextColor: "#555b63", cellTextColor: "#3b3b3b",
} satisfies Partial<ThemeDefaultParams>;

const standardDark = {
  backgroundColor: "#0d1117", foregroundColor: "#d5d8dc", borderColor: "#3a4049",
  headerBackgroundColor: "#15181d", headerTextColor: "#aeb4bc", cellTextColor: "#d5d8dc",
} satisfies Partial<ThemeDefaultParams>;

function family(
  id: string,
  name: string,
  description: string,
  base: TableBaseThemeId,
  lightParams: Partial<ThemeDefaultParams> = {},
  darkParams: Partial<ThemeDefaultParams> = lightParams,
  defaultColor?: string,
  defaultTemperature?: TableTemperature,
): FOTableThemeFamily {
  return {
    id, name, description, base, defaultColor, defaultTemperature,
    light: { params: { ...standardLight, ...lightParams, browserColorScheme: "light" } },
    dark: { params: { ...standardDark, ...darkParams, browserColorScheme: "dark" } },
  };
}

export const tableThemeFamilies: readonly FOTableThemeFamily[] = [
  family("quartz", "Quartz", "Neutral workbench surfaces and restrained contrast.", "quartz",
    { borderRadius: 0, wrapperBorder: false, headerFontWeight: 600 },
  ),
  family("balham", "Balham", "A warm, dense ledger with strong structure.", "balham",
    {
      backgroundColor: "#fffaf0", foregroundColor: "#463f32", borderColor: "#c9bda8", cellTextColor: "#463f32",
      headerBackgroundColor: "#dfd2ba", headerTextColor: "#342d23", oddRowBackgroundColor: "#f5ecdc",
      selectedRowBackgroundColor: "#dac79f", fontFamily: "DM Mono, monospace", headerFontWeight: 700,
      borderRadius: 0, wrapperBorder: false, headerColumnBorder: true,
    },
    {
      backgroundColor: "#211e19", foregroundColor: "#ddd0b9", borderColor: "#625847", cellTextColor: "#ddd0b9",
      headerBackgroundColor: "#3b342a", headerTextColor: "#f0e3c9", oddRowBackgroundColor: "#29251f",
      selectedRowBackgroundColor: "#514632", fontFamily: "DM Mono, monospace", headerFontWeight: 700,
      borderRadius: 0, wrapperBorder: false, headerColumnBorder: true,
    },
    "#a88952", "warm",
  ),
  family("material", "Material", "Airy surfaces, soft selection, and rounded controls.", "material",
    {
      backgroundColor: "#fafafa", foregroundColor: "#37474f", borderColor: "#e0e0e0", cellTextColor: "#37474f",
      headerBackgroundColor: "#eceff1", headerTextColor: "#263238", selectedRowBackgroundColor: "#dbeafe",
      fontFamily: "Manrope, sans-serif", headerFontWeight: 500, borderRadius: 8, wrapperBorder: false,
    },
    {
      backgroundColor: "#202124", foregroundColor: "#e8eaed", borderColor: "#3c4043", cellTextColor: "#e8eaed",
      headerBackgroundColor: "#292a2d", headerTextColor: "#f1f3f4", selectedRowBackgroundColor: "#394457",
      fontFamily: "Manrope, sans-serif", headerFontWeight: 500, borderRadius: 8, wrapperBorder: false,
    },
  ),
  family("alpine", "Alpine", "Cool blue chrome with crisp, classic contrast.", "alpine",
    {
      backgroundColor: "#f7fbff", foregroundColor: "#24364b", borderColor: "#9fb4ca", cellTextColor: "#24364b",
      headerBackgroundColor: "#c9d9e8", headerTextColor: "#17283b", oddRowBackgroundColor: "#edf4fa",
      selectedRowBackgroundColor: "#b8d6ee", fontFamily: "Arial, sans-serif", headerFontWeight: 700,
      borderRadius: 2, wrapperBorder: false, headerColumnBorder: true,
    },
    {
      backgroundColor: "#101923", foregroundColor: "#d6e4f0", borderColor: "#486078", cellTextColor: "#d6e4f0",
      headerBackgroundColor: "#1e3449", headerTextColor: "#f0f7fc", oddRowBackgroundColor: "#152331",
      selectedRowBackgroundColor: "#294b67", fontFamily: "Arial, sans-serif", headerFontWeight: 700,
      borderRadius: 2, wrapperBorder: false, headerColumnBorder: true,
    },
    "#4c7fa8", "cool",
  ),
];

export const defaultTablePreferences: FOTablePreferences = {
  themeFamilyId: "quartz",
  overrides: {
    density: "compact",
    rowHeight: 34,
    headerHeight: 32,
    showRowBorders: true,
    showColumnBorders: false,
    stripedRows: false,
    useAccentColor: false,
    customColor: "#a88952",
    temperature: "warm",
  },
};

function baseTheme(id: TableBaseThemeId) {
  if (id === "balham") return themeBalham;
  if (id === "material") return themeMaterial;
  if (id === "alpine") return themeAlpine;
  return themeQuartz;
}

const spacingByDensity: Record<TableDensity, number> = { compact: 4, comfortable: 6, spacious: 8 };

export function blendHex(foreground: string, background: string, opacity: number) {
  const parse = (color: string) => color.match(/^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i)?.slice(1).map((value) => Number.parseInt(value, 16));
  const foregroundRgb = parse(foreground);
  const backgroundRgb = parse(background);
  if (!foregroundRgb || !backgroundRgb) return background;
  return `#${foregroundRgb.map((channel, index) => Math.round(channel * opacity + backgroundRgb[index] * (1 - opacity)).toString(16).padStart(2, "0")).join("")}`;
}

const temperatureColorKeys = [
  "backgroundColor", "foregroundColor", "borderColor", "cellTextColor", "headerBackgroundColor",
  "headerTextColor", "oddRowBackgroundColor", "selectedRowBackgroundColor",
] as const;

function variantForTemperature(family: FOTableThemeFamily, mode: ThemeMode, temperature: TableTemperature): FOTableThemeVariant {
  const variant = family[mode];
  if (!family.defaultTemperature || temperature === family.defaultTemperature) return variant;
  const target = temperature === "warm" ? "#a88952" : "#4c7fa8";
  const params = { ...variant.params } as Record<string, unknown>;
  for (const key of temperatureColorKeys) {
    const value = params[key];
    if (typeof value === "string" && /^#[\da-f]{6}$/i.test(value)) params[key] = blendHex(target, value, mode === "light" ? 0.22 : 0.16);
  }
  return { params: params as Partial<ThemeDefaultParams> };
}

export interface ResolvedTablePalette {
  accent: string;
  background: string;
  headerBackground: string;
  selectedBackground: string;
  border: string;
  text: string;
  headerText: string;
  usesChosenColor: boolean;
}

export function resolveTablePalette(preferences: FOTablePreferences, mode: ThemeMode, accentColor: string): ResolvedTablePalette {
  const family = tableThemeFamilies.find((candidate) => candidate.id === preferences.themeFamilyId) ?? tableThemeFamilies[0];
  const overrides = preferences.overrides;
  const variant = variantForTemperature(family, mode, overrides.temperature);
  const stringParam = (value: unknown, fallback: string) => typeof value === "string" ? value : fallback;
  const baseBackground = stringParam(variant.params.backgroundColor, mode === "light" ? standardLight.backgroundColor : standardDark.backgroundColor);
  const baseHeader = stringParam(variant.params.headerBackgroundColor, baseBackground);
  const baseSelected = stringParam(variant.params.selectedRowBackgroundColor, baseHeader);
  const baseBorder = stringParam(variant.params.borderColor, mode === "light" ? standardLight.borderColor : standardDark.borderColor);
  const baseText = stringParam(variant.params.cellTextColor ?? variant.params.foregroundColor, mode === "light" ? standardLight.cellTextColor : standardDark.cellTextColor);
  const baseHeaderText = stringParam(variant.params.headerTextColor, baseText);
  const hasCustomColor = Boolean(family.defaultColor) && overrides.customColor.toLowerCase() !== family.defaultColor?.toLowerCase();
  const usesChosenColor = Boolean(family.defaultColor) && (overrides.useAccentColor || hasCustomColor);
  const chosenColor = overrides.useAccentColor ? accentColor : overrides.customColor;
  if (!usesChosenColor) return {
    accent: family.defaultColor && family.defaultTemperature && overrides.temperature !== family.defaultTemperature
      ? blendHex(overrides.temperature === "warm" ? "#a88952" : "#4c7fa8", family.defaultColor, mode === "light" ? 0.22 : 0.16)
      : family.defaultColor ?? accentColor,
    background: baseBackground, headerBackground: baseHeader, selectedBackground: baseSelected,
    border: baseBorder, text: baseText, headerText: baseHeaderText, usesChosenColor: false,
  };
  return {
    accent: chosenColor,
    background: blendHex(chosenColor, baseBackground, mode === "light" ? 0.09 : 0.12),
    headerBackground: blendHex(chosenColor, baseBackground, mode === "light" ? 0.3 : 0.27),
    selectedBackground: blendHex(chosenColor, baseBackground, mode === "light" ? 0.25 : 0.32),
    border: blendHex(chosenColor, baseBorder, mode === "light" ? 0.25 : 0.3),
    text: blendHex(chosenColor, mode === "light" ? "#111111" : "#ffffff", mode === "light" ? 0.1 : 0.08),
    headerText: blendHex(chosenColor, mode === "light" ? "#080808" : "#ffffff", mode === "light" ? 0.12 : 0.06),
    usesChosenColor: true,
  };
}

/** The app's font size the table's row and header heights were chosen for; larger text makes them taller. */
const roomPerFontPixel = 2;

export function resolveTableTheme(preferences: FOTablePreferences, mode: ThemeMode, accentColor: string, fontSize: number) {
  const family = tableThemeFamilies.find((candidate) => candidate.id === preferences.themeFamilyId) ?? tableThemeFamilies[0];
  const overrides = preferences.overrides;
  const variant = variantForTemperature(family, mode, overrides.temperature);
  const palette = resolveTablePalette(preferences, mode, accentColor);
  return baseTheme(family.base).withParams({
    ...variant.params,
    accentColor: palette.accent,
    ...(palette.usesChosenColor ? {
      backgroundColor: palette.background,
      headerBackgroundColor: palette.headerBackground,
      selectedRowBackgroundColor: palette.selectedBackground,
      borderColor: palette.border,
      foregroundColor: palette.text,
      cellTextColor: palette.text,
      headerTextColor: palette.headerText,
    } : {}),
    spacing: spacingByDensity[overrides.density],
    rowHeight: Math.max(overrides.rowHeight, Math.round(fontSize * roomPerFontPixel)),
    headerHeight: Math.max(overrides.headerHeight, Math.round(fontSize * roomPerFontPixel)),
    fontSize,
    rowBorder: overrides.showRowBorders,
    columnBorder: overrides.showColumnBorders,
    oddRowBackgroundColor: overrides.stripedRows
      ? { ref: "foregroundColor", mix: 0.04, onto: "backgroundColor" }
      : { ref: "backgroundColor" },
  });
}
