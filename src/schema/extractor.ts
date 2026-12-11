import type { ExtractionDiagnostics, ExtractionResult, ExtractionSchema, FieldRule, Listing } from "../types";

const CURRENCIES: Readonly<Record<string, string>> = { "£": "GBP", "€": "EUR", "$": "USD", CHF: "CHF" };
const PRICE = /(£|€|\$|CHF)\s?(\d[\d.,]*)/;

/** Applies a validated schema to a document. Pure DOM work, no LLM, no network. */
export class SchemaExtractor {
  extract(root: ParentNode, schema: ExtractionSchema): ExtractionResult {
    const bad = this.findInvalidSelector(root, schema);
    if (bad) return { listings: [], error: `Invalid CSS selector for "${bad.where}": ${bad.selector}` };
    const cards = Array.from(root.querySelectorAll(schema.card));
    const fieldHits: Record<string, number> = Object.fromEntries(Object.keys(schema.fields).map((k) => [k, 0]));
    const listings: Listing[] = [];
    for (const card of cards) {
      const values = this.readFields(card, schema);
      for (const key of Object.keys(values)) fieldHits[key] = (fieldHits[key] ?? 0) + 1;
      const listing = this.toListing(values, findImageUrl(card));
      if (listing) listings.push(listing);
    }
    const diagnostics: ExtractionDiagnostics = { cardsMatched: cards.length, fieldHits };
    return { listings, diagnostics };
  }

  /** Only a real DOM can say whether a selector parses; report it so the LLM can correct it. */
  private findInvalidSelector(root: ParentNode, schema: ExtractionSchema): { where: string; selector: string } | null {
    const candidates: Array<[string, string]> = [["card", schema.card]];
    for (const [key, rule] of Object.entries(schema.fields)) {
      if (rule.selector !== "") candidates.push([key, rule.selector]);
    }
    for (const [where, selector] of candidates) {
      try {
        root.querySelector(selector);
      } catch {
        return { where, selector };
      }
    }
    return null;
  }

  private readFields(card: Element, schema: ExtractionSchema): Record<string, string> {
    const values: Record<string, string> = {};
    for (const [key, rule] of Object.entries(schema.fields)) {
      const value = this.readField(card, rule);
      if (value) values[key] = value;
    }
    return values;
  }

  private toListing(values: Record<string, string>, imageUrl: string | null): Listing | null {
    const name = values["name"];
    if (!name) return null;

    const priceText = values["price"] ?? null;
    const parsed = priceText ? this.parsePrice(priceText) : null;
    const { name: _n, location, dates, board, price: _p, ...rest } = values;
    return {
      name,
      location: location ?? null,
      dates: dates ?? null,
      board: board ?? null,
      priceText,
      price: parsed?.amount ?? null,
      currency: parsed?.currency ?? null,
      extras: rest,
      ...(imageUrl ? { imageUrl } : {}),
    };
  }

  private readField(card: Element, rule: FieldRule): string | null {
    const target = rule.selector === "" ? card : card.querySelector(rule.selector);
    if (!target) return null;
    let text = rule.attribute ? (target.getAttribute(rule.attribute) ?? "") : (target.textContent ?? "");
    text = text.replace(/\s+/g, " ").trim();
    if (text !== "" && rule.pattern) {
      const m = new RegExp(rule.pattern).exec(text);
      text = m ? (m[1] ?? m[0]) : "";
    }
    return text === "" ? null : text;
  }

  private parsePrice(text: string): { amount: number; currency: string } | null {
    const m = PRICE.exec(text);
    if (!m) return null;
    const symbol = m[1] ?? "";
    const digits = (m[2] ?? "").replace(/,(?=\d{3}\b)/g, "").replace(/\.$/, "");
    const amount = Number.parseFloat(digits);
    return Number.isFinite(amount) ? { amount, currency: CURRENCIES[symbol] ?? symbol } : null;
  }
}

const IMAGE_ATTRS: readonly string[] = ["src", "data-src", "data-lazy-src", "data-original"];

/** First usable photo URL inside a card, handling lazy-loaded and srcset images. https only. */
export function findImageUrl(card: Element): string | null {
  const base = card.ownerDocument.baseURI;
  const candidates: string[] = [];
  for (const img of Array.from(card.querySelectorAll("img"))) {
    for (const attr of IMAGE_ATTRS) candidates.push(img.getAttribute(attr) ?? "");
    candidates.push(firstSrcset(img.getAttribute("srcset") ?? img.getAttribute("data-srcset") ?? ""));
  }
  for (const source of Array.from(card.querySelectorAll("picture source"))) {
    candidates.push(firstSrcset(source.getAttribute("srcset") ?? ""));
  }
  for (const raw of candidates) {
    const value = raw.trim();
    if (value === "" || value.startsWith("data:")) continue;
    try {
      const url = new URL(value, base);
      if (url.protocol === "https:" && url.href.length <= 2000) return url.href;
    } catch {
      // not a URL; try the next candidate
    }
  }
  return null;
}

function firstSrcset(srcset: string): string {
  return srcset.split(",")[0]?.trim().split(/\s+/)[0] ?? "";
}
