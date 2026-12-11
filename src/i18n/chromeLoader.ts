import { DEFAULT_MESSAGES } from "./english";
import { loadTranslator, resolveLocale, type MessageLoader } from "./locales";
import type { Messages, Translator } from "./translator";
import type { PreferencesRepository } from "../settings/preferences";

/** Reads `_locales/<code>/messages.json` from the installed extension. */
export const extensionMessageLoader: MessageLoader = async (code) => {
  const response = await fetch(chrome.runtime.getURL(`_locales/${code}/messages.json`));
  return response.ok ? ((await response.json()) as Messages) : null;
};

/** The translator for the user's saved language choice (or the browser language when set to "auto"). */
export async function translatorFromPreferences(preferences: PreferencesRepository): Promise<Translator> {
  const { language } = await preferences.load();
  const locale = resolveLocale(language, chrome.i18n.getUILanguage());
  return loadTranslator(locale, extensionMessageLoader, DEFAULT_MESSAGES);
}
