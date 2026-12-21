import type { PageSample } from "../types";
import { SchemaCache } from "../schema/cache";
import { testIdOf, type CardFinder } from "./cardFinder";
import type { DomReducer } from "./reducer";
import { SearchContextParser } from "../context/searchContext";

const SAMPLE_CARDS = 3;
const SIMPLE_CLASS = /^-?[A-Za-z_][\w-]*$/;

export class PageSampler {
  constructor(
    private readonly finder: CardFinder,
    private readonly reducer: DomReducer,
    private readonly search: SearchContextParser = new SearchContextParser(),
  ) {}

  sample(doc: Document, url: URL, loadId?: string): PageSample | null {
    const group = this.finder.find(doc.body);
    if (!group) return null;
    const sensitive = sensitiveFields(doc);
    const sampleHtml = group.cards
      .slice(0, SAMPLE_CARDS)
      .map((card) => this.reducer.reduce(card))
      .join("\n");
    const cardHint = sharedSelector(group.cards);
    return {
      url: url.origin + url.pathname,
      host: url.host,
      pathKey: SchemaCache.pathKey(url.pathname),
      cardCount: group.cards.length,
      sampleHtml,
      ...(cardHint !== null ? { cardHint } : {}),
      ...(loadId ? { loadId } : {}),
      search: this.search.parse(url.href),
      ...(sensitive ? { sensitive } : {}),
    };
  }
}

/**
 * A selector every found card satisfies (shared test id, else tag + shared classes), so the LLM
 * doesn't have to guess which classes are common from the few cards it sees.
 */
export function sharedSelector(cards: readonly Element[]): string | null {
  const first = cards[0];
  if (!first) return null;
  const testId = testIdOf(first);
  if (testId !== null && cards.every((c) => testIdOf(c) === testId)) {
    const eq = testId.indexOf("=");
    return `[${testId.slice(0, eq)}="${testId.slice(eq + 1).replace(/["\\]/g, "\\$&")}"]`;
  }
  const tag = first.tagName.toLowerCase();
  if (!cards.every((c) => c.tagName.toLowerCase() === tag)) return null;
  const shared = Array.from(first.classList).filter(
    (cls) => SIMPLE_CLASS.test(cls) && cards.every((c) => c.classList.contains(cls)),
  );
  return shared.length > 0 ? `${tag}.${shared.join(".")}` : null;
}

const PAYMENT_FIELDS = 'input[autocomplete^="cc-"], input[name*="cardnumber" i], input[id*="cardnumber" i], input[name*="card_number" i], input[name*="cvv" i], input[name*="cvc" i]';

/**
 * Payment-card inputs anywhere, or a password box the user can see, mean a checkout or sign-in page:
 * never analysed. Hidden login pop-ups (common in site headers) don't count when the browser can tell.
 */
export function sensitiveFields(doc: Document): "password" | "payment" | null {
  if (doc.querySelector(PAYMENT_FIELDS)) return "payment";
  const layout = doc.body.getClientRects().length > 0; // false in test DOMs without layout
  for (const input of Array.from(doc.querySelectorAll<HTMLInputElement>('input[type="password"]'))) {
    if (input.closest('[hidden], [aria-hidden="true"], template, dialog:not([open])')) continue;
    if (layout && input.getClientRects().length === 0) continue;
    return "password";
  }
  return null;
}
