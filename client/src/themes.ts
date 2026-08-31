import { foDarkTheme, foLightTheme, foThemeFamily, type ThemeFamily, type VSCodeColorTheme } from "@finding-order/standard-layout";
import { blendHex, defaultTablePreferences, resolveTablePalette, tableThemeFamilies, type FOTablePreferences } from "./tableThemes";

type ThemeColors = NonNullable<VSCodeColorTheme["colors"]>;

function appThemeFamily(id: string, name: string, light: ThemeColors, dark: ThemeColors): ThemeFamily {
  return {
    id,
    name,
    light: { ...foLightTheme, name: `${name} Light`, type: "light", colors: { ...foLightTheme.colors, ...light } },
    dark: { ...foDarkTheme, name: `${name} Dark`, type: "dark", colors: { ...foDarkTheme.colors, ...dark } },
  };
}

const theme2026 = appThemeFamily("2026", "2026",
  {
    focusBorder: "#0069cc", foreground: "#202020", descriptionForeground: "#606060",
    "activityBar.background": "#fafafd", "activityBar.foreground": "#202020", "activityBar.inactiveForeground": "#606060", "activityBar.activeBackground": "#d6d6d6",
    "sideBar.background": "#fafafd", "sideBar.foreground": "#202020", "sideBar.border": "#f0f1f2",
    "editor.background": "#ffffff", "editor.foreground": "#202020", "editorGroup.border": "#e5e5e5", "editorGroupHeader.tabsBackground": "#fafafd",
    "tab.activeBackground": "#ffffff", "tab.activeForeground": "#202020", "tab.inactiveBackground": "#fafafd", "tab.inactiveForeground": "#606060", "tab.hoverBackground": "#ffffff",
    "list.hoverBackground": "#00000014", "list.activeSelectionBackground": "#00000025", "list.activeSelectionForeground": "#202020",
    "statusBar.background": "#fafafd", "statusBar.foreground": "#606060", "statusBar.border": "#f0f1f2", "statusBarItem.hoverBackground": "#e3e3e5",
  },
  {
    focusBorder: "#3994bcb3", foreground: "#bfbfbf", descriptionForeground: "#8c8c8c",
    "activityBar.background": "#191a1b", "activityBar.foreground": "#bfbfbf", "activityBar.inactiveForeground": "#8c8c8c", "activityBar.activeBackground": "#313233",
    "sideBar.background": "#191a1b", "sideBar.foreground": "#bfbfbf", "sideBar.border": "#2a2b2c",
    "editor.background": "#121314", "editor.foreground": "#bbbebf", "editorGroup.border": "#ffffff17", "editorGroupHeader.tabsBackground": "#191a1b",
    "tab.activeBackground": "#313233", "tab.activeForeground": "#bfbfbf", "tab.inactiveBackground": "#191a1b", "tab.inactiveForeground": "#8c8c8c", "tab.hoverBackground": "#242526",
    "list.hoverBackground": "#ffffff14", "list.activeSelectionBackground": "#ffffff22", "list.activeSelectionForeground": "#ededed",
    "statusBar.background": "#191a1b", "statusBar.foreground": "#8c8c8c", "statusBar.border": "#2a2b2c", "statusBarItem.hoverBackground": "#323233",
  });

const modern = appThemeFamily("modern", "Modern",
  {
    focusBorder: "#005fb8", foreground: "#3b3b3b", descriptionForeground: "#616161",
    "activityBar.background": "#f8f8f8", "activityBar.foreground": "#1f1f1f", "activityBar.inactiveForeground": "#616161", "activityBar.activeBackground": "#00000012",
    "sideBar.background": "#f8f8f8", "sideBar.foreground": "#3b3b3b", "sideBar.border": "#e5e5e5",
    "editor.background": "#ffffff", "editor.foreground": "#3b3b3b", "editorGroup.border": "#e5e5e5", "editorGroupHeader.tabsBackground": "#f8f8f8",
    "tab.activeBackground": "#e8e8e8", "tab.activeForeground": "#3b3b3b", "tab.inactiveBackground": "#f8f8f8", "tab.inactiveForeground": "#868686", "tab.hoverBackground": "#f2f2f2",
    "list.hoverBackground": "#f2f2f2", "list.activeSelectionBackground": "#e8e8e8", "list.activeSelectionForeground": "#000000",
    "statusBar.background": "#f8f8f8", "statusBar.foreground": "#616161", "statusBar.border": "#e5e5e5",
  },
  {
    focusBorder: "#0078d4", foreground: "#cccccc", descriptionForeground: "#9d9d9d",
    "activityBar.background": "#181818", "activityBar.foreground": "#d7d7d7", "activityBar.inactiveForeground": "#868686", "activityBar.activeBackground": "#ffffff16",
    "sideBar.background": "#181818", "sideBar.foreground": "#cccccc", "sideBar.border": "#2b2b2b",
    "editor.background": "#1f1f1f", "editor.foreground": "#cccccc", "editorGroup.border": "#ffffff17", "editorGroupHeader.tabsBackground": "#181818",
    "tab.activeBackground": "#313131", "tab.activeForeground": "#ffffff", "tab.inactiveBackground": "#181818", "tab.inactiveForeground": "#9d9d9d", "tab.hoverBackground": "#2b2b2b",
    "list.hoverBackground": "#2b2b2b", "statusBar.background": "#181818", "statusBar.foreground": "#868686", "statusBar.border": "#2b2b2b",
  });

const plus = appThemeFamily("plus", "Plus",
  {
    "activityBarBadge.background": "#007acc", "sideBarTitle.foreground": "#6f6f6f", "editor.background": "#ffffff", "editor.foreground": "#000000", "list.hoverBackground": "#e8e8e8",
  },
  {
    "activityBarBadge.background": "#007acc", "sideBarTitle.foreground": "#bbbbbb", "editor.background": "#1e1e1e", "editor.foreground": "#d4d4d4",
  });

const visualStudio = appThemeFamily("visual-studio", "Visual Studio",
  {
    foreground: "#000000", descriptionForeground: "#6f6f6f", "editor.background": "#ffffff", "editor.foreground": "#000000", "sideBarTitle.foreground": "#6f6f6f",
  },
  {
    foreground: "#d4d4d4", descriptionForeground: "#bbbbbb", "editor.background": "#1e1e1e", "editor.foreground": "#d4d4d4", "sideBarTitle.foreground": "#bbbbbb",
  });

const highContrast = appThemeFamily("high-contrast", "High Contrast",
  {
    focusBorder: "#0f4a85", foreground: "#000000", descriptionForeground: "#292929", contrastBorder: "#0f4a85",
    "activityBar.background": "#ffffff", "activityBar.foreground": "#000000", "activityBar.inactiveForeground": "#292929", "activityBar.activeBackground": "#dddddd",
    "sideBar.background": "#ffffff", "sideBar.foreground": "#000000", "sideBar.border": "#0f4a85", "editor.background": "#ffffff", "editor.foreground": "#000000", "editorGroup.border": "#0f4a85",
    "tab.activeBackground": "#dddddd", "tab.activeForeground": "#000000", "tab.inactiveBackground": "#ffffff", "tab.inactiveForeground": "#292929",
    "list.hoverBackground": "#dddddd", "list.activeSelectionBackground": "#0f4a85", "list.activeSelectionForeground": "#ffffff", "statusBar.background": "#ffffff", "statusBar.foreground": "#000000", "statusBar.border": "#0f4a85",
  },
  {
    focusBorder: "#f38518", foreground: "#ffffff", descriptionForeground: "#ffffff", contrastBorder: "#6fc3df",
    "activityBar.background": "#000000", "activityBar.foreground": "#ffffff", "activityBar.inactiveForeground": "#ffffff", "activityBar.activeBackground": "#383a49",
    "sideBar.background": "#000000", "sideBar.foreground": "#ffffff", "sideBar.border": "#6fc3df", "editor.background": "#000000", "editor.foreground": "#ffffff", "editorGroup.border": "#6fc3df",
    "tab.activeBackground": "#383a49", "tab.activeForeground": "#ffffff", "tab.inactiveBackground": "#000000", "tab.inactiveForeground": "#ffffff",
    "list.hoverBackground": "#383a49", "list.activeSelectionBackground": "#008000", "list.activeSelectionForeground": "#ffffff", "statusBar.background": "#000000", "statusBar.foreground": "#ffffff", "statusBar.border": "#6fc3df",
  });

const solarized = appThemeFamily("solarized", "Solarized",
  {
    focusBorder: "#b49471", foreground: "#657b83", descriptionForeground: "#586e75",
    "activityBar.background": "#ddd6c1", "activityBar.foreground": "#584c27", "activityBar.inactiveForeground": "#657b83", "activityBar.activeBackground": "#c9c1aa",
    "sideBar.background": "#eee8d5", "sideBar.foreground": "#586e75", "sideBar.border": "#ddd6c1", "editor.background": "#fdf6e3", "editor.foreground": "#657b83", "editorGroup.border": "#ddd6c1",
    "editorGroupHeader.tabsBackground": "#d9d2c2", "tab.activeBackground": "#eee8d5", "tab.activeForeground": "#586e75", "tab.inactiveBackground": "#d3cbb7", "tab.inactiveForeground": "#586e75",
    "list.hoverBackground": "#dfca8844", "list.activeSelectionBackground": "#dfca88", "list.activeSelectionForeground": "#6c6c6c", "statusBar.background": "#eee8d5", "statusBar.foreground": "#586e75",
  },
  {
    focusBorder: "#2aa19899", foreground: "#839496", descriptionForeground: "#93a1a1",
    "activityBar.background": "#003847", "activityBar.foreground": "#d6dbdb", "activityBar.inactiveForeground": "#93a1a1", "activityBar.activeBackground": "#005a6f",
    "sideBar.background": "#00212b", "sideBar.foreground": "#93a1a1", "sideBar.border": "#00212b", "editor.background": "#002b36", "editor.foreground": "#839496", "editorGroup.border": "#00212b",
    "editorGroupHeader.tabsBackground": "#004052", "tab.activeBackground": "#00505f", "tab.activeForeground": "#d6dbdb", "tab.inactiveBackground": "#004052", "tab.inactiveForeground": "#93a1a1",
    "list.hoverBackground": "#004454aa", "list.activeSelectionBackground": "#005a6f", "list.activeSelectionForeground": "#d6dbdb", "statusBar.background": "#00212b", "statusBar.foreground": "#93a1a1",
  });

export const tableLinkedThemeIds: Readonly<Record<string, string>> = {
  "table-balham": "balham",
  "table-alpine": "alpine",
};

export function isTableLinkedTheme(themeFamilyId: string) {
  return themeFamilyId in tableLinkedThemeIds;
}

export function createTableLinkedThemeFamily(themeFamilyId: string, preferences: FOTablePreferences, accentColor: string): ThemeFamily {
  const tableFamilyId = tableLinkedThemeIds[themeFamilyId] ?? preferences.themeFamilyId;
  const tableFamily = tableThemeFamilies.find((family) => family.id === tableFamilyId) ?? tableThemeFamilies[0];
  const linkedPreferences = { ...preferences, themeFamilyId: tableFamilyId };
  const colorsForMode = (mode: "light" | "dark"): ThemeColors => {
    const palette = resolveTablePalette(linkedPreferences, mode, accentColor);
    const temperatureAnchor = linkedPreferences.overrides.temperature === "warm" ? "#a88952" : "#4c7fa8";
    const themeColor = blendHex(temperatureAnchor, palette.accent, 0.2);
    const text = blendHex(themeColor, mode === "light" ? "#111111" : "#ffffff", mode === "light" ? 0.08 : 0.06);
    const strongText = blendHex(themeColor, mode === "light" ? "#080808" : "#ffffff", mode === "light" ? 0.1 : 0.04);
    const canvas = blendHex(themeColor, mode === "light" ? "#f3f3f3" : "#191a1b", mode === "light" ? 0.07 : 0.09);
    const sidebar = blendHex(themeColor, mode === "light" ? "#f8f8f8" : "#141619", mode === "light" ? 0.05 : 0.07);
    const editor = blendHex(themeColor, mode === "light" ? "#ffffff" : "#101318", mode === "light" ? 0.025 : 0.06);
    const activeSurface = blendHex(themeColor, mode === "light" ? "#e8e8e8" : "#2d2f31", mode === "light" ? 0.09 : 0.12);
    const border = blendHex(themeColor, mode === "light" ? "#b8bcc2" : "#30343a", mode === "light" ? 0.12 : 0.16);
    const muted = blendHex(text, editor, mode === "light" ? 0.62 : 0.66);
    const hover = blendHex(themeColor, sidebar, mode === "light" ? 0.08 : 0.14);
    return {
      focusBorder: themeColor, foreground: text, descriptionForeground: muted,
      "activityBar.background": canvas, "activityBar.foreground": strongText,
      "activityBar.inactiveForeground": muted, "activityBar.activeBackground": activeSurface,
      "activityBarBadge.background": themeColor, "activityBarBadge.foreground": strongText,
      "sideBar.background": sidebar, "sideBar.foreground": text, "sideBar.border": border,
      "sideBarTitle.foreground": muted, "editor.background": editor, "editor.foreground": text,
      "editorGroup.border": border, "editorGroupHeader.tabsBackground": editor,
      "tab.activeBackground": activeSurface, "tab.activeForeground": strongText,
      "tab.inactiveBackground": editor, "tab.inactiveForeground": muted, "tab.hoverBackground": hover,
      "list.hoverBackground": hover, "list.activeSelectionBackground": activeSurface,
      "list.activeSelectionForeground": text, "statusBar.background": canvas,
      "statusBar.foreground": muted, "statusBar.border": border, "statusBarItem.hoverBackground": hover,
    };
  };
  return appThemeFamily(themeFamilyId, tableFamily.name, colorsForMode("light"), colorsForMode("dark"));
}

const tableLinkedThemes = Object.entries(tableLinkedThemeIds).map(([themeFamilyId, tableFamilyId]) => {
  const tableFamily = tableThemeFamilies.find((family) => family.id === tableFamilyId) ?? tableThemeFamilies[0];
  const preferences: FOTablePreferences = {
    ...defaultTablePreferences,
    themeFamilyId: tableFamily.id,
    overrides: {
      ...defaultTablePreferences.overrides,
      customColor: tableFamily.defaultColor ?? defaultTablePreferences.overrides.customColor,
      temperature: tableFamily.defaultTemperature ?? defaultTablePreferences.overrides.temperature,
    },
  };
  return createTableLinkedThemeFamily(themeFamilyId, preferences, tableFamily.defaultColor ?? defaultTablePreferences.overrides.customColor);
});

export const betterContactsThemeFamilies: readonly ThemeFamily[] = [
  foThemeFamily,
  theme2026,
  modern,
  plus,
  visualStudio,
  highContrast,
  solarized,
  ...tableLinkedThemes,
];
