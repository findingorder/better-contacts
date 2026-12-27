import { useEffect, useState } from "react";
import type { ThemeMode } from "./ThemeToggle";

export function useThemePreference(storageKey = "fo-color-scheme", defaultTheme: ThemeMode = "dark") {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    if (typeof window === "undefined") return defaultTheme;
    const stored = window.localStorage.getItem(storageKey);
    return stored === "light" || stored === "dark" ? stored : defaultTheme;
  });

  useEffect(() => {
    window.localStorage.setItem(storageKey, theme);
  }, [storageKey, theme]);

  return [theme, setTheme] as const;
}
