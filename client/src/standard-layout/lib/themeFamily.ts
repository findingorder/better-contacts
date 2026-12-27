import { useEffect, useState } from "react";
import type { ThemeMode } from "./ThemeToggle";
import type { ThemeFamily, VSCodeColorTheme } from "./types";

export function themeForMode(family: ThemeFamily, mode: ThemeMode): VSCodeColorTheme {
  return family[mode];
}

export function useThemeFamilyPreference(
  families: readonly ThemeFamily[],
  storageKey = "fo-theme-family",
  defaultFamilyId = families[0]?.id,
) {
  if (!families.length) throw new Error("useThemeFamilyPreference requires at least one theme family");

  const [familyId, setFamilyId] = useState(() => {
    if (typeof window === "undefined") return defaultFamilyId ?? families[0].id;
    const stored = window.localStorage.getItem(storageKey);
    return families.some((family) => family.id === stored) ? stored! : defaultFamilyId ?? families[0].id;
  });

  const family = families.find((candidate) => candidate.id === familyId) ?? families[0];

  useEffect(() => {
    window.localStorage.setItem(storageKey, family.id);
  }, [family.id, storageKey]);

  return [family, setFamilyId] as const;
}
