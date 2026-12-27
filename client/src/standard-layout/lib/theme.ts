import type { CSSProperties } from "react";
import { foDarkTheme, foLightTheme } from "./themes";
import type { VSCodeColorTheme, VSCodeWorkbenchColor, WorkbenchTheme } from "./types";

const cssVariableByColor: Record<VSCodeWorkbenchColor, string> = {
  focusBorder: "--fo-focus-border",
  foreground: "--fo-text",
  descriptionForeground: "--fo-muted",
  contrastBorder: "--fo-contrast-border",
  "activityBar.background": "--fo-activity",
  "activityBar.foreground": "--fo-activity-foreground",
  "activityBar.inactiveForeground": "--fo-activity-inactive-foreground",
  "activityBar.activeBackground": "--fo-activity-active-background",
  "activityBar.activeBorder": "--fo-activity-active-border",
  "activityBarBadge.background": "--fo-activity-badge-background",
  "activityBarBadge.foreground": "--fo-activity-badge-foreground",
  "sideBar.background": "--fo-sidebar",
  "sideBar.foreground": "--fo-sidebar-foreground",
  "sideBar.border": "--fo-sidebar-border",
  "sideBarTitle.foreground": "--fo-sidebar-title-foreground",
  "editor.background": "--fo-editor",
  "editor.foreground": "--fo-editor-foreground",
  "editorGroup.border": "--fo-editor-group-border",
  "editorGroupHeader.tabsBackground": "--fo-tabbar",
  "editorGroupHeader.tabsBorder": "--fo-tabs-border",
  "tab.activeBackground": "--fo-tab-active",
  "tab.activeForeground": "--fo-tab-active-foreground",
  "tab.activeBorderTop": "--fo-tab-active-border-top",
  "tab.inactiveBackground": "--fo-tab",
  "tab.inactiveForeground": "--fo-tab-inactive-foreground",
  "tab.hoverBackground": "--fo-tab-hover-background",
  "tab.hoverForeground": "--fo-tab-hover-foreground",
  "list.hoverBackground": "--fo-hover",
  "list.activeSelectionBackground": "--fo-selection",
  "list.activeSelectionForeground": "--fo-selection-foreground",
  "statusBar.background": "--fo-status-background",
  "statusBar.foreground": "--fo-status-foreground",
  "statusBar.border": "--fo-status-border",
  "statusBarItem.hoverBackground": "--fo-status-hover-background",
  "statusBarItem.hoverForeground": "--fo-status-hover-foreground",
  "statusBarItem.activeBackground": "--fo-status-active-background",
};

export const supportedWorkbenchColors = Object.freeze(Object.keys(cssVariableByColor) as VSCodeWorkbenchColor[]);

export function vscodeThemeToCssVariables(theme: VSCodeColorTheme): CSSProperties {
  const variables: Record<string, string> = {};
  for (const color of supportedWorkbenchColors) {
    const value = theme.colors?.[color];
    if (value) variables[cssVariableByColor[color]] = value;
  }
  const activityBackground = theme.colors?.["activityBar.background"];
  if (activityBackground) variables["--fo-canvas"] = activityBackground;
  return variables as CSSProperties;
}

export function resolveTheme(theme: WorkbenchTheme): { className: string; style: CSSProperties } {
  if (theme === "system") return { className: "fo-theme-system", style: {} };
  const resolved = theme === "dark" ? foDarkTheme : theme === "light" ? foLightTheme : theme;
  return { className: `fo-theme-${resolved.type}`, style: vscodeThemeToCssVariables(resolved) };
}
