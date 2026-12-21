import type { ExtractionDiagnostics, ExtractionResult, ExtractionSchema, FieldRule, Listing } from "../types";
import { PriceTermsClassifier } from "./priceTerms";
import { findDealUrl, LINK_FIELDS } from "../dom/dealLink";
import { findGuestRating } from "../reviews/cardRating";

const CURRENCIES: Readonly<Record<string, string>> = { "£": "GBP", "€": "EUR", "$": "USD", CHF: "CHF" };
const PRICE = /(£|€|\$|CHF)\s?(\d[\d.,]*)/;
const CURRENCY_SYMBOL = /£|€|\$|CHF/;

/** Applies a validated schema to a document. Pure DOM work, no LLM, no network. */
const MAX_CARD_TEXT = 1500;
const MAX_PRICE_CONTEXT = 240;

export class SchemaExtractor {
  constructor(private readonly terms: PriceTermsClassifier = new PriceTermsClassifier()) {}

  extract(root: ParentNode, schema: ExtractionSchema): ExtractionResult {
    const bad = this.findInvalidSelector(root, schema);
    if (bad) return { listings: [], error: `Invalid CSS selector for "${bad.where}": ${bad.selector}` };
    const cards = Array.from(root.querySelectorAll(schema.card));
    const fieldHits: Record<string, number> = Object.fromEntries(Object.keys(schema.fields).map((k) => [k, 0]));
    const listings: Listing[] = [];
    for (const card of cards) {
      const values = this.readFields(card, schema);
      for (const key of Object.keys(values)) fieldHits[key] = (fieldHits[key] ?? 0) + 1;
      const learnedLink = Object.entries(schema.fields).find(([key]) => LINK_FIELDS.has(key))?.[1];
      const listing = this.toListing(values, findImageUrl(card), findDealUrl(card, values["name"] ?? null, learnedLink));
      if (!listing) continue;
      const guestRating = findGuestRating(card, values);
      listings.push(this.withTerms(guestRating ? { ...listing, guestRating } : listing, card, schema));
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
      let value = this.readField(card, rule);
      if (value && key === "price") value = this.withCurrency(card, rule, value);
      if (value) values[key] = value;
    }
    return values;
  }

  /**
   * Sites often split a price across elements (`<span>£</span><span>1080</span><span>pp</span>`), so the
   * selector the AI picks yields a bare "1080". Borrow the symbol from the enclosing element when so.
   */
  private withCurrency(card: Element, rule: FieldRule, value: string): string {
    if (CURRENCY_SYMBOL.test(value) || !/^\d[\d.,]*$/.test(value) || rule.selector === "" || rule.attribute) return value;
    const target = card.querySelector(rule.selector);
    for (let el = target?.parentElement ?? null, hops = 0; el && hops < 3 && card.contains(el); el = el.parentElement, hops++) {
      const text = (el.textContent ?? "").replace(/\s+/g, " ");
      const at = text.indexOf(value);
      const before = at > 0 ? text.slice(Math.max(0, at - 6), at) : "";
      const symbol = /(£|€|\$|CHF)\s?$/.exec(before)?.[1];
      if (symbol) return `${symbol}${value}`;
    }
    return value;
  }

  /** Reads what the price means (per person, party size, flights, board, nights) from the card's own text. */
  private withTerms(listing: Listing, card: Element, schema: ExtractionSchema): Listing {
    const rule = schema.fields["price"];
    const priceEl = rule && rule.selector !== "" ? card.querySelector(rule.selector) : null;
    let context = "";
    for (let el = priceEl?.parentElement ?? null, hops = 0; el && hops < 2 && card.contains(el); el = el.parentElement, hops++) {
      context = spacedText(el);
    }
    const terms = this.terms.classify({
      price: listing.price,
      currency: listing.currency,
      priceText: listing.priceText,
      priceContext: context.slice(0, MAX_PRICE_CONTEXT),
      cardText: spacedText(card).slice(0, MAX_CARD_TEXT),
      board: listing.board,
      dates: listing.dates,
      extras: listing.extras,
    });
    return { ...listing, terms };
  }

  private toListing(values: Record<string, string>, imageUrl: string | null, detailUrl: string | null): Listing | null {
    const name = values["name"];
    if (!name) return null;

    const priceText = values["price"] ?? null;
    const parsed = priceText ? this.parsePrice(priceText) : null;
    const { name: _n, location, dates, board, price: _p, ...others } = values;
    // The link is a URL for the panel, not listing text: it stays out of extras (which the AI reads).
    const rest = Object.fromEntries(Object.entries(others).filter(([key]) => !LINK_FIELDS.has(key)));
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
      ...(detailUrl ? { detailUrl } : {}),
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

const SKIP_TEXT: ReadonlySet<string> = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"]);

/** Text with a space between elements, so "£642pp" and "Based on 2 people" don't run together as textContent would. */
export function spacedText(root: Element): string {
  const parts: string[] = [];
  const walk = (node: Node): void => {
    if (node.nodeType === 3) parts.push(node.nodeValue ?? "");
    else if (node.nodeType === 1 && !SKIP_TEXT.has((node as Element).tagName.toUpperCase())) node.childNodes.forEach(walk);
  };
  walk(root);
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

const PLAIN_SRC_ATTRS: readonly string[] = ["data-src", "data-lazy-src", "data-original", "src"];
/** Class/attribute hints that an <img> is a blurred or tiny stand-in shown until the real photo loads. */
const PLACEHOLDER = /placeholder|blur|skeleton|lazyload-?pre|spacer|loading|1x1|pixel/i;
const MAX_URL = 2000;

interface Candidate {
  readonly url: string;
  /** Best guess at the image's pixel width; 0 when unknown. */
  readonly width: number;
  readonly placeholder: boolean;
}

/**
 * The best photo URL inside a card, https only. Prefers real photos over lazy-load placeholders and
 * the widest source available (srcset descriptors, then the width the browser actually loaded).
 */
export function findImageUrl(card: Element): string | null {
  const base = card.ownerDocument.baseURI;
  const candidates: Candidate[] = [];
  for (const img of Array.from(card.querySelectorAll("img"))) {
    const placeholder = PLACEHOLDER.test(img.className) || PLACEHOLDER.test(img.getAttribute("src") ?? "");
    const loaded = (img as HTMLImageElement).naturalWidth || 0;
    const sets = [img.getAttribute("srcset"), img.getAttribute("data-srcset")];
    for (const set of sets) if (set) candidates.push(...fromSrcset(set, base, placeholder));
    const current = (img as HTMLImageElement).currentSrc;
    if (current) pushUrl(candidates, current, base, loaded, placeholder);
    for (const attr of PLAIN_SRC_ATTRS) pushUrl(candidates, img.getAttribute(attr) ?? "", base, loaded, placeholder);
  }
  for (const source of Array.from(card.querySelectorAll("picture source"))) {
    candidates.push(...fromSrcset(source.getAttribute("srcset") ?? "", base, false));
  }
  // Real photos first, then the widest; stable order (page order) otherwise.
  const best = candidates
    .map((c, order) => ({ c, order }))
    .sort((a, b) => Number(a.c.placeholder) - Number(b.c.placeholder) || b.c.width - a.c.width || a.order - b.order)[0];
  return best?.c.url ?? null;
}

function pushUrl(out: Candidate[], raw: string, base: string, width: number, placeholder: boolean): void {
  const value = raw.trim();
  if (value === "" || value.startsWith("data:")) return;
  try {
    const url = new URL(value, base);
    if (url.protocol === "https:" && url.href.length <= MAX_URL) out.push({ url: url.href, width, placeholder });
  } catch {
    // not a URL
  }
}

/** "a.jpg 400w, b.jpg 800w" (or 1x/2x) -> candidates carrying their declared width. */
function fromSrcset(srcset: string, base: string, placeholder: boolean): Candidate[] {
  const out: Candidate[] = [];
  for (const part of srcset.split(/,\s+|,(?=\S+\s+\d)/)) {
    const [url, descriptor] = part.trim().split(/\s+/);
    if (!url) continue;
    const n = Number.parseFloat(descriptor ?? "");
    const width = Number.isFinite(n) ? (descriptor?.endsWith("x") ? n * 400 : n) : 0;
    pushUrl(out, url, base, width, placeholder);
  }
  return out;
}
