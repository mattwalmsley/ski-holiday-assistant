import defaultMessages from "../../static/_locales/en_GB/messages.json";
import { DEFAULT_LOCALE } from "./locales";
import { BundleTranslator, type Messages, type Translator } from "./translator";

/** The default-locale strings, compiled in: the last link of every fallback chain and the default in tests. */
export const DEFAULT_MESSAGES: Messages = defaultMessages as Messages;

export function englishTranslator(): Translator {
  return new BundleTranslator(DEFAULT_LOCALE, [DEFAULT_MESSAGES]);
}
