/** One entry of a Chrome `_locales/<locale>/messages.json` file. */
export interface MessageEntry {
  readonly message: string;
  readonly placeholders?: Readonly<Record<string, { readonly content: string }>>;
}
export type Messages = Readonly<Record<string, MessageEntry>>;

export type UnitSystem = "metric" | "imperial";

/** What the rest of the code sees: no `chrome.i18n` calls scattered around, and trivial to fake in tests. */
export interface Translator {
  /** Locale of the first message bundle in the chain, e.g. "de_CH". */
  readonly locale: string;
  /** BCP 47 tag for `Intl`, e.g. "de-CH". */
  readonly intlLocale: string;
  /** English name of the language, used to tell the AI which language to answer in. */
  readonly languageName: string;
  readonly units: UnitSystem;
  t(key: string, ...substitutions: ReadonlyArray<string | number>): string;
}

/**
 * Expands one message in Chrome's format: `$NAME$` is replaced by that placeholder's `content`
 * (`$1`, `$2` … index into `substitutions`); `$$` is a literal dollar sign.
 */
export function formatMessage(entry: MessageEntry, substitutions: ReadonlyArray<string | number>): string {
  const placeholders = new Map<string, string>();
  for (const [name, def] of Object.entries(entry.placeholders ?? {})) placeholders.set(name.toLowerCase(), def.content);
  return entry.message.replace(/\$([A-Za-z0-9_@]+)\$|\$\$/g, (match, name: string | undefined) => {
    if (name === undefined) return "$";
    const content = placeholders.get(name.toLowerCase());
    if (content === undefined) return match;
    return content.replace(/\$(\d)/g, (_m, digit: string) => String(substitutions[Number(digit) - 1] ?? ""));
  });
}

/** Looks a key up through a fallback chain (most specific bundle first). A missing key shows as the key itself. */
export class BundleTranslator implements Translator {
  constructor(
    readonly locale: string,
    private readonly chain: readonly Messages[],
  ) {}

  get intlLocale(): string {
    return this.locale.replace("_", "-");
  }

  get languageName(): string {
    return this.raw("languageEnglishName") ?? "English";
  }

  get units(): UnitSystem {
    return this.raw("unitSystem") === "imperial" ? "imperial" : "metric";
  }

  t(key: string, ...substitutions: ReadonlyArray<string | number>): string {
    for (const bundle of this.chain) {
      const entry = bundle[key];
      if (entry) return formatMessage(entry, substitutions);
    }
    return key;
  }

  private raw(key: string): string | null {
    for (const bundle of this.chain) {
      const entry = bundle[key];
      if (entry) return entry.message;
    }
    return null;
  }
}
