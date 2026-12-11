export interface CardGroup {
  readonly parent: Element;
  readonly cards: readonly Element[];
  readonly score: number;
}

const SKIP_TAGS: ReadonlySet<string> = new Set(["SCRIPT", "STYLE", "SVG", "NOSCRIPT", "HEAD"]);

/**
 * Heuristic locator for "the repeated blocks that contain prices" – i.e. the
 * listing cards on a results page. Site-agnostic by design.
 */
export class CardFinder {
  constructor(
    private readonly pricePattern: RegExp = /[£€$]\s?\d/,
    private readonly minCards: number = 2,
    private readonly minPriceRatio: number = 0.6,
  ) {}

  find(root: ParentNode): CardGroup | null {
    let best: CardGroup | null = null;
    for (const parent of Array.from(root.querySelectorAll("*"))) {
      if (SKIP_TAGS.has(parent.tagName.toUpperCase())) continue;
      for (const cards of this.groupBySignature(parent).values()) {
        if (cards.length < this.minCards) continue;
        const withPrice = cards.filter((c) => this.pricePattern.test(c.textContent ?? "")).length;
        const ratio = withPrice / cards.length;
        if (ratio < this.minPriceRatio) continue;
        const avgLen = cards.reduce((sum, c) => sum + (c.textContent ?? "").length, 0) / cards.length;
        const score = cards.length * ratio * Math.log(avgLen + 1);
        if (!best || score > best.score) best = { parent, cards, score };
      }
    }
    return best;
  }

  private groupBySignature(parent: Element): Map<string, Element[]> {
    const groups = new Map<string, Element[]>();
    for (const child of Array.from(parent.children)) {
      if (SKIP_TAGS.has(child.tagName.toUpperCase())) continue;
      const classes = Array.from(child.classList).sort().join(".");
      const key = `${child.tagName}.${classes}`;
      const list = groups.get(key);
      if (list) list.push(child);
      else groups.set(key, [child]);
    }
    return groups;
  }
}
