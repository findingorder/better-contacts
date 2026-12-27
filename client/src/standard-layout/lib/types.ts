import type { CSSProperties, ReactNode } from "react";

export type ColorScheme = "light" | "dark" | "system";

export type VSCodeWorkbenchColor =
  | "focusBorder"
  | "foreground"
  | "descriptionForeground"
  | "contrastBorder"
  | "activityBar.background"
  | "activityBar.foreground"
  | "activityBar.inactiveForeground"
  | "activityBar.activeBackground"
  | "activityBar.activeBorder"
  | "activityBarBadge.background"
  | "activityBarBadge.foreground"
  | "sideBar.background"
  | "sideBar.foreground"
  | "sideBar.border"
  | "sideBarTitle.foreground"
  | "editor.background"
  | "editor.foreground"
  | "editorGroup.border"
  | "editorGroupHeader.tabsBackground"
  | "editorGroupHeader.tabsBorder"
  | "tab.activeBackground"
  | "tab.activeForeground"
  | "tab.activeBorderTop"
  | "tab.inactiveBackground"
  | "tab.inactiveForeground"
  | "tab.hoverBackground"
  | "tab.hoverForeground"
  | "list.hoverBackground"
  | "list.activeSelectionBackground"
  | "list.activeSelectionForeground"
  | "statusBar.background"
  | "statusBar.foreground"
  | "statusBar.border"
  | "statusBarItem.hoverBackground"
  | "statusBarItem.hoverForeground"
  | "statusBarItem.activeBackground";

export interface VSCodeColorTheme {
  $schema?: string;
  name?: string;
  include?: string;
  type: "light" | "dark";
  colors?: Partial<Record<VSCodeWorkbenchColor, string>> & Record<string, string | undefined>;
  tokenColors?: unknown;
  semanticHighlighting?: boolean;
  semanticTokenColors?: Record<string, unknown>;
}

export interface ThemeFamily {
  id: string;
  name: string;
  light: VSCodeColorTheme & { type: "light" };
  dark: VSCodeColorTheme & { type: "dark" };
}

export type WorkbenchTheme = ColorScheme | VSCodeColorTheme;

export interface ActivityItem {
  id: string;
  label: string;
  icon: ReactNode;
  badge?: string | number;
  disabled?: boolean;
}

export interface WorkbenchTab {
  id: string;
  label: string;
  icon?: ReactNode;
  content: ReactNode;
  closeable?: boolean;
  dirty?: boolean;
}

export interface SidebarProps {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}

export interface StatusBarItem {
  id: string;
  content: ReactNode;
  label?: string;
  onClick?: () => void;
}

export interface StandardLayoutProps {
  ariaLabel?: string;
  logo: ReactNode;
  logoLabel?: string;
  activities: ActivityItem[];
  activeActivityId: string;
  onActivityChange: (activityId: string) => void;
  bottomActivities?: ActivityItem[];
  leftSidebar?: ReactNode;
  leftSidebarOpen?: boolean;
  leftSidebarWidth?: number;
  onLeftSidebarWidthChange?: (width: number) => void;
  tabs: WorkbenchTab[];
  activeTabId: string;
  onTabChange: (tabId: string) => void;
  onTabClose?: (tabId: string) => void;
  tabActions?: ReactNode;
  editorToolbar?: ReactNode;
  rightSidebar?: ReactNode;
  rightSidebarOpen?: boolean;
  rightSidebarWidth?: number;
  onRightSidebarWidthChange?: (width: number) => void;
  statusLeft?: StatusBarItem[];
  statusRight?: StatusBarItem[];
  statusLeftAlignment?: "workbench" | "editor";
  accentColor?: string;
  theme?: WorkbenchTheme;
  minSidebarWidth?: number;
  maxSidebarWidth?: number;
  className?: string;
  style?: CSSProperties;
}
