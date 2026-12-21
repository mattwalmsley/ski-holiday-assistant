import type { Translator } from "./translator";

/**
 * Fills a static page from the translator. `data-i18n="key"` sets the element's text;
 * `data-i18n-attr="aria-label:key;title:key2"` sets attributes. The HTML keeps the default-locale
 * text inline, so the page is readable even before this runs.
 */
export function localizeDocument(root: Document, translator: Translator): void {
  root.documentElement.lang = translator.intlLocale;
  for (const node of root.querySelectorAll<HTMLElement>("[data-i18n]")) {
    const key = node.dataset["i18n"];
    if (key) node.textContent = translator.t(key);
  }
  for (const node of root.querySelectorAll<HTMLElement>("[data-i18n-attr]")) {
    for (const pair of (node.dataset["i18nAttr"] ?? "").split(";")) {
      const [attribute, key] = pair.split(":").map((s) => s.trim());
      if (attribute && key) node.setAttribute(attribute, translator.t(key));
    }
  }
}
