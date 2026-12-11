import type { Messages, Translator } from "./translator";
import { BundleTranslator } from "./translator";

export const DEFAULT_LOCALE = "en_GB";

export interface LocaleInfo {
  readonly code: string;
  /** Always shown in its own language, so a user who landed in the wrong one can still find theirs. */
  readonly nativeName: string;
}

export const SUPPORTED_LOCALES: readonly LocaleInfo[] = [
  { code: "en_GB", nativeName: "English (UK)" },
  { code: "en_US", nativeName: "English (US)" },
  { code: "en_CA", nativeName: "English (Canada)" },
  { code: "fr", nativeName: "Français" },
  { code: "fr_CA", nativeName: "Français (Canada)" },
  { code: "es", nativeName: "Español" },
  { code: "de", nativeName: "Deutsch" },
  { code: "de_CH", nativeName: "Deutsch (Schweiz)" },
  { code: "de_AT", nativeName: "Deutsch (Österreich)" },
  { code: "it", nativeName: "Italiano" },
  { code: "ca", nativeName: "Català" },
];

/** "auto" follows the browser's UI language; anything else is a code from SUPPORTED_LOCALES. */
export type LanguagePreference = "auto" | string;

const CODES = new Set(SUPPORTED_LOCALES.map((l) => l.code));

export const isSupportedLocale = (code: string): boolean => CODES.has(code);

/** "de-ch", "de_CH" and "DE-CH" all become "de_CH". */
export function normaliseLocale(tag: string): string {
  const [language = "", region] = tag.replace("-", "_").split("_");
  return region ? `${language.toLowerCase()}_${region.toUpperCase()}` : language.toLowerCase();
}

/** The bundle chain for a locale, most specific first: de_AT, de, then the default. */
export function localeChain(locale: string): string[] {
  const chain: string[] = [];
  const add = (code: string): void => {
    if (isSupportedLocale(code) && !chain.includes(code)) chain.push(code);
  };
  const normal = normaliseLocale(locale);
  add(normal);
  add(normal.split("_")[0] ?? "");
  add(DEFAULT_LOCALE);
  return chain;
}

/** Picks the locale to show: the user's explicit choice if valid, else the browser language, else the default. */
export function resolveLocale(preference: LanguagePreference, browserLanguage: string): string {
  if (preference !== "auto" && isSupportedLocale(preference)) return preference;
  return localeChain(browserLanguage)[0] ?? DEFAULT_LOCALE;
}

/** Loads one locale's messages; resolves null when that file doesn't exist. */
export type MessageLoader = (locale: string) => Promise<Messages | null>;

/**
 * Builds a translator for `locale` by loading its fallback chain. Chrome's own `chrome.i18n` always
 * follows the browser language, so to honour the in-app language choice we read the message files ourselves.
 */
export async function loadTranslator(locale: string, load: MessageLoader, bundledDefault: Messages): Promise<Translator> {
  const resolved = localeChain(locale)[0] ?? DEFAULT_LOCALE;
  const bundles: Messages[] = [];
  for (const code of localeChain(resolved)) {
    if (code === DEFAULT_LOCALE) {
      bundles.push(bundledDefault); // always available, even if the file can't be fetched
      continue;
    }
    const messages = await load(code).catch(() => null);
    if (messages) bundles.push(messages);
  }
  if (!bundles.includes(bundledDefault)) bundles.push(bundledDefault);
  return new BundleTranslator(resolved, bundles);
}
