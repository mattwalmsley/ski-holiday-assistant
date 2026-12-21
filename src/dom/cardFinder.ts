import { TEST_ID_ATTRS } from "./reducer";

export interface CardGroup {
  readonly parent: Element;
  readonly cards: readonly Element[];
  readonly score: number;
}

const SKIP_TAGS: ReadonlySet<string> = new Set(["SCRIPT", "STYLE", "SVG", "NOSCRIPT", "HEAD"]);

/** Cards whose class lists overlap at least this much belong together (modifiers like `is-promoted` differ). */
const MIN_CLASS_SIMILARITY = 0.5;

interface Cluster {
  readonly tag: string;
  readonly testId: string | null;
  readonly classes: ReadonlySet<string>;
  readonly members: Element[];
}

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
      for (const cards of this.groupSiblings(parent)) {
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

  /**
   * Groups a parent's children that look like the same component: same tag, same test id
   * (data-qa etc.) when present, and mostly the same classes.
   */
  private groupSiblings(parent: Element): Element[][] {
    const clusters: Cluster[] = [];
    for (const child of Array.from(parent.children)) {
      const tag = child.tagName.toUpperCase();
      if (SKIP_TAGS.has(tag)) continue;
      const testId = testIdOf(child);
      const classes = new Set(Array.from(child.classList));
      const home = clusters.find(
        (c) => c.tag === tag && c.testId === testId && similarity(c.classes, classes) >= MIN_CLASS_SIMILARITY,
      );
      if (home) home.members.push(child);
      else clusters.push({ tag, testId, classes, members: [child] });
    }
    return clusters.map((c) => c.members);
  }
}

/** The element's own test-id attribute (e.g. `data-qa="product-card"`), if it has one. */
export function testIdOf(el: Element): string | null {
  for (const name of TEST_ID_ATTRS) {
    const value = el.getAttribute(name);
    if (value !== null && value !== "") return `${name}=${value}`;
  }
  return null;
}

function similarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let shared = 0;
  for (const x of a) if (b.has(x)) shared++;
  return shared / (a.size + b.size - shared);
}
