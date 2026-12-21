import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_MESSAGES, englishTranslator } from "../src/i18n/english";
import { LocaleFormat } from "../src/i18n/format";
import { localizeDocument } from "../src/i18n/localize";
import {
  DEFAULT_LOCALE, loadTranslator, localeChain, normaliseLocale, resolveLocale, SUPPORTED_LOCALES,
  type MessageLoader,
} from "../src/i18n/locales";
import { BundleTranslator, formatMessage, type Messages } from "../src/i18n/translator";

const dir = "static/_locales";
const read = (locale: string): Messages => JSON.parse(readFileSync(`${dir}/${locale}/messages.json`, "utf8")) as Messages;
const placeholdersOf = (m: Messages[string]): string[] => [...(m.message.match(/\$[A-Za-z0-9_@]+\$/g) ?? [])].map((x) => x.toLowerCase()).sort();
const contentOf = (m: Messages[string]): string[] => Object.entries(m.placeholders ?? {}).map(([k, v]) => `${k}=${v.content}`).sort();

/** Languages that must be complete; the regional variants only override what differs. */
const COMPLETE = ["en_GB", "fr", "es", "de", "it", "ca"];
const VARIANTS = ["en_US", "en_CA", "fr_CA", "de_CH", "de_AT"];

describe("locale files", () => {
  it("exist for exactly the supported locales", () => {
    expect(readdirSync(dir).sort()).toEqual(SUPPORTED_LOCALES.map((l) => l.code).sort());
  });

  it.each(COMPLETE)("%s has exactly the default keys", (locale) => {
    expect(Object.keys(read(locale)).sort()).toEqual(Object.keys(DEFAULT_MESSAGES).sort());
  });

  it.each([...COMPLETE, ...VARIANTS])("%s keeps the same placeholders as the default", (locale) => {
    const messages = read(locale);
    for (const [key, entry] of Object.entries(messages)) {
      const base = DEFAULT_MESSAGES[key];
      expect(base, `${locale} has unknown key ${key}`).toBeDefined();
      if (!base) continue;
      expect(placeholdersOf(entry), `${locale}.${key}`).toEqual(placeholdersOf(base));
      expect(contentOf(entry), `${locale}.${key}`).toEqual(contentOf(base));
    }
  });

  it.each(VARIANTS)("%s only overrides, and overrides something", (locale) => {
    const n = Object.keys(read(locale)).length;
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(Object.keys(DEFAULT_MESSAGES).length / 2);
  });

  it.each([...COMPLETE, ...VARIANTS])("%s has no empty message and names its language", (locale) => {
    for (const [key, entry] of Object.entries(read(locale))) expect(entry.message.trim(), `${locale}.${key}`).not.toBe("");
    expect(read(locale)["languageEnglishName"]?.message ?? read("en_GB")["languageEnglishName"]?.message).toBeTruthy();
  });

  it("keeps the store description within Chrome's 132 character limit in every locale", () => {
    for (const { code } of SUPPORTED_LOCALES) {
      const text = read(code)["extDescription"]?.message;
      if (text !== undefined) expect(text.length, code).toBeLessThanOrEqual(132);
    }
  });

  it("only uses keys the code and pages ask for (no dead translations)", () => {
    const source = ["src/sidepanel/sidepanel.ts", "src/options/options.ts", "src/analysis/analyser.ts", "src/background/service.ts",
      "src/background/tabGateway.ts", "src/theme.ts", "src/compare/ratings.ts", "src/ui/mountainRating.ts", "src/compare/interests.ts", "src/ui/priorities.ts", "src/ui/profileEditor.ts", "src/pinned/compare.ts", "src/pinned/export.ts", "src/compare/profile.ts", "src/ui/notices.ts", "src/ui/keyStatus.ts", "src/sidepanel/reliabilityPanel.ts", "src/options/modelTestView.ts", "src/snow/breakdownView.ts", "src/ui/liftPassView.ts", "src/ui/reviewView.ts", "static/sidepanel.html", "static/options.html", "static/manifest.json"]
      .map((f) => readFileSync(f, "utf8")).join("\n");
    const unused = Object.keys(DEFAULT_MESSAGES).filter((key) => !source.includes(key) && !["unitSystem", "languageEnglishName"].includes(key));
    expect(unused).toEqual([]);
  });
});

describe("static pages", () => {
  it.each(["sidepanel", "options"])("%s.html uses only known keys and its inline text matches the default locale", (page) => {
    const doc = new DOMParser().parseFromString(readFileSync(`static/${page}.html`, "utf8"), "text/html");
    for (const node of doc.querySelectorAll<HTMLElement>("[data-i18n]")) {
      const key = node.dataset["i18n"] ?? "";
      expect(DEFAULT_MESSAGES[key], `unknown key ${key}`).toBeDefined();
      expect(node.textContent?.trim(), key).toBe(englishTranslator().t(key));
    }
    for (const node of doc.querySelectorAll<HTMLElement>("[data-i18n-attr]")) {
      for (const pair of (node.dataset["i18nAttr"] ?? "").split(";")) {
        const [attr, key] = pair.split(":");
        expect(DEFAULT_MESSAGES[key ?? ""], `unknown key ${key}`).toBeDefined();
        const inline = node.getAttribute(attr ?? "");
        if (inline !== null) expect(inline, `${key}`).toBe(englishTranslator().t(key ?? ""));
      }
    }
  });

  it("manifest strings resolve in the default locale", () => {
    const manifest = JSON.parse(readFileSync("static/manifest.json", "utf8")) as Record<string, unknown>;
    expect(manifest["default_locale"]).toBe(DEFAULT_LOCALE);
    for (const key of ["extName", "extDescription", "actionTitle"]) expect(DEFAULT_MESSAGES[key]).toBeDefined();
  });

  it("localizeDocument swaps text and attributes", () => {
    document.body.innerHTML = '<button data-i18n="save" data-i18n-attr="title:settings" title="x">Save</button>';
    localizeDocument(document, new BundleTranslator("de", [read("de")]));
    const button = document.querySelector("button");
    expect(button?.textContent).toBe("Speichern");
    expect(button?.title).toBe("Einstellungen");
    expect(document.documentElement.lang).toBe("de");
  });
});

describe("message formatting", () => {
  it("substitutes placeholders, in any order, and handles $$", () => {
    const entry = { message: "$B$ then $A$ costs $$5", placeholders: { a: { content: "$1" }, b: { content: "$2" } } };
    expect(formatMessage(entry, ["x", "y"])).toBe("y then x costs $5");
  });
  it("shows the key for a missing message", () => {
    expect(new BundleTranslator("en_GB", [{}]).t("nope")).toBe("nope");
  });
  it("fills the real messages", () => {
    expect(englishTranslator().t("progRating", 1, 5, 12)).toBe("Rating listings 1–5 of 12…");
    expect(new BundleTranslator("fr", [read("fr")]).t("progRating", 1, 5, 12)).toBe("Notation des offres 1–5 sur 12…");
  });
});

describe("locale resolution and fallback", () => {
  it("normalises tags", () => {
    expect(normaliseLocale("de-ch")).toBe("de_CH");
    expect(normaliseLocale("FR")).toBe("fr");
  });
  it("chains regional to language to default", () => {
    expect(localeChain("de-AT")).toEqual(["de_AT", "de", "en_GB"]);
    expect(localeChain("en-US")).toEqual(["en_US", "en_GB"]);
    expect(localeChain("fr-FR")).toEqual(["fr", "en_GB"]);
    expect(localeChain("ja")).toEqual(["en_GB"]);
  });
  it("prefers an explicit choice and otherwise the browser language", () => {
    expect(resolveLocale("fr_CA", "de")).toBe("fr_CA");
    expect(resolveLocale("auto", "es-MX")).toBe("es");
    expect(resolveLocale("auto", "ja-JP")).toBe("en_GB");
    expect(resolveLocale("klingon", "it")).toBe("it");
  });

  const loader: MessageLoader = (code) => Promise.resolve(SUPPORTED_LOCALES.some((l) => l.code === code) ? read(code) : null);

  it("de_AT overrides, then falls back to de, then to English", async () => {
    const tr = await loadTranslator("de_AT", loader, DEFAULT_MESSAGES);
    expect(tr.t("srcInclusions")).toContain("Liftkarte"); // de_AT override
    expect(tr.t("save")).toBe("Speichern"); // from de
    expect(tr.locale).toBe("de_AT");
    expect(tr.languageName).toBe("German (Austria)");
    const broken = await loadTranslator("de_AT", () => Promise.resolve(null), DEFAULT_MESSAGES);
    expect(broken.t("save")).toBe("Save"); // files unreadable: bundled English still works
  });

  it("de_CH uses ss instead of ß", async () => {
    const ch = await loadTranslator("de_CH", loader, DEFAULT_MESSAGES);
    expect(ch.t("tileHint")).not.toContain("ß");
    expect((await loadTranslator("de", loader, DEFAULT_MESSAGES)).t("tileHint")).toContain("ß");
  });

  it("en_US spells and measures the American way", async () => {
    const us = await loadTranslator("en_US", loader, DEFAULT_MESSAGES);
    expect(us.t("analysePage")).toBe("Analyze this page");
    expect(us.units).toBe("imperial");
    expect((await loadTranslator("en_CA", loader, DEFAULT_MESSAGES)).units).toBe("metric");
  });
});

describe("LocaleFormat", () => {
  const fmt = async (code: string): Promise<LocaleFormat> => new LocaleFormat(await loadTranslator(code, (c) => Promise.resolve(read(c)), DEFAULT_MESSAGES));

  it("names months and formats numbers per locale", async () => {
    expect((await fmt("de_AT")).month(1)).toBe("Jänner");
    expect((await fmt("de")).month(1)).toBe("Januar");
    expect((await fmt("fr")).month(12)).toBe("décembre");
    expect((await fmt("de")).rating(4)).toBe("4,0");
    expect((await fmt("en_GB")).rating(4)).toBe("4.0");
  });

  it("converts units for US English only", async () => {
    expect((await fmt("en_GB")).snowfall(25.4)).toMatch(/25\.4\s?cm/);
    expect((await fmt("en_US")).snowfall(25.4)).toMatch(/10\s?in/);
    expect((await fmt("en_US")).temperature(0)).toMatch(/32/);
    expect((await fmt("en_CA")).temperature(0)).toMatch(/0/);
    expect((await fmt("en_US")).height(1000)).toMatch(/3,281/);
  });
});
