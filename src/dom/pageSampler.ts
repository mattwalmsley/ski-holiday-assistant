import type { PageSample } from "../types";
import { SchemaCache } from "../schema/cache";
import { testIdOf, type CardFinder } from "./cardFinder";
import type { DomReducer } from "./reducer";

const SAMPLE_CARDS = 3;
const SIMPLE_CLASS = /^-?[A-Za-z_][\w-]*$/;

export class PageSampler {
  constructor(private readonly finder: CardFinder, private readonly reducer: DomReducer) {}

  sample(doc: Document, url: URL): PageSample | null {
    const group = this.finder.find(doc.body);
    if (!group) return null;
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
