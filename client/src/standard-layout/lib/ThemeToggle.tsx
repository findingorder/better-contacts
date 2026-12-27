export type ThemeMode = "light" | "dark";

export interface ThemeToggleProps {
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  className?: string;
}

export function ThemeToggle({ theme, onThemeChange, className = "" }: ThemeToggleProps) {
  const nextTheme = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      className={`fo-theme-toggle ${className}`.trim()}
      role="switch"
      aria-checked={theme === "dark"}
      aria-label={`Use ${nextTheme} mode`}
      title={`Use ${nextTheme} mode`}
      onClick={() => onThemeChange(nextTheme)}
    >
      <span className="fo-theme-toggle-sun" aria-hidden="true">☀</span>
      <span className="fo-theme-toggle-moon" aria-hidden="true">☾</span>
      <span className="fo-theme-toggle-thumb" aria-hidden="true" />
    </button>
  );
}
