import type { ThemePreference } from "./settings/preferences";

const ORDER: readonly ThemePreference[] = ["system", "light", "dark"];
const LABEL: Readonly<Record<ThemePreference, string>> = { system: "System", light: "Light", dark: "Dark" };
const ICON: Readonly<Record<ThemePreference, string>> = { system: "◐", light: "☀", dark: "☾" };

/** "system" removes the override so the CSS follows prefers-color-scheme. */
export function applyTheme(root: HTMLElement, theme: ThemePreference): void {
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
}

export function nextTheme(theme: ThemePreference): ThemePreference {
  return ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length] ?? "system";
}

export function themeButtonLabel(theme: ThemePreference): { icon: string; label: string } {
  return { icon: ICON[theme], label: `Theme: ${LABEL[theme]}. Click to change.` };
}
