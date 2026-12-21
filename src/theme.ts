import type { Translator } from "./i18n/translator";
import type { ThemePreference } from "./settings/preferences";
import type { IconName } from "./ui/icons";

const ORDER: readonly ThemePreference[] = ["system", "light", "dark"];
const LABEL_KEY: Readonly<Record<ThemePreference, string>> = { system: "themeSystem", light: "themeLight", dark: "themeDark" };
/** Icon names from the bundled Material set (src/ui/icons.ts), not text glyphs, so they match the rest of the panel. */
const ICON: Readonly<Record<ThemePreference, IconName>> = { system: "contrast", light: "lightMode", dark: "darkMode" };

/** "system" removes the override so the CSS follows prefers-color-scheme. */
export function applyTheme(root: HTMLElement, theme: ThemePreference): void {
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
}

export function nextTheme(theme: ThemePreference): ThemePreference {
  return ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length] ?? "system";
}

export function themeButtonLabel(theme: ThemePreference, translator: Translator): { icon: IconName; label: string } {
  return { icon: ICON[theme], label: translator.t("themeButton", translator.t(LABEL_KEY[theme])) };
}
