import type { PageSample } from "../types";
import { SchemaCache } from "../schema/cache";
import type { CardFinder } from "./cardFinder";
import type { DomReducer } from "./reducer";

export class PageSampler {
  constructor(private readonly finder: CardFinder, private readonly reducer: DomReducer) {}

  sample(doc: Document, url: URL): PageSample | null {
    const group = this.finder.find(doc.body);
    if (!group) return null;
    const sampleHtml = group.cards
      .slice(0, 2)
      .map((card) => this.reducer.reduce(card))
      .join("\n");
    return {
      url: url.origin + url.pathname,
      host: url.host,
      pathKey: SchemaCache.pathKey(url.pathname),
      cardCount: group.cards.length,
      sampleHtml,
    };
  }
}
