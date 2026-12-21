export interface ReducerOptions {
  readonly maxChars: number;
  readonly maxTextPerNode: number;
  readonly maxAttrChars: number;
}

const DROP_TAGS: ReadonlySet<string> = new Set([
  "SCRIPT", "STYLE", "SVG", "NOSCRIPT", "LINK", "META", "IFRAME", "CANVAS", "VIDEO", "AUDIO", "PICTURE", "SOURCE",
]);
/** Attributes sites add for their own tests: stable, so always kept whole. */
export const TEST_ID_ATTRS: ReadonlySet<string> = new Set([
  "data-qa", "data-testid", "data-test-id", "data-test", "data-cy", "data-automation",
]);
const KEEP_ATTRS: ReadonlySet<string> = new Set(["class", "id", "alt", "title", "href", "role", "datetime", "itemprop"]);

/** Shrinks a DOM subtree to the structure an LLM needs to write selectors. */
export class DomReducer {
  constructor(
    private readonly options: ReducerOptions = { maxChars: 10000, maxTextPerNode: 120, maxAttrChars: 80 },
    private readonly pricePattern: RegExp = /[£€$]\s?\d/,
  ) {}

  reduce(element: Element): string {
    const clone = element.cloneNode(true) as Element;
    this.cleanAttributes(clone);
    this.prune(clone);
    const html = clone.outerHTML.replace(/\s+/g, " ").replace(/> </g, "><").trim();
    if (html.length <= this.options.maxChars) return html;
    // Over budget: keep the start of the card, but never lose the part that holds the price,
    // which on bloated cards (flight modals, galleries) sits far past the cut.
    const tail = this.priceAreas(clone);
    const marker = "…[truncated]";
    const head = html.slice(0, Math.max(0, this.options.maxChars - tail.length - marker.length));
    return tail === "" ? `${head}${marker}` : `${head}${marker}<!-- price areas -->${tail}`;
  }

  /** Small reduced snippets (the price element plus a little context) for up to three price-looking spots. */
  private priceAreas(root: Element): string {
    const snippets: string[] = [];
    const seen = new Set<Element>();
    for (const el of Array.from(root.querySelectorAll("*"))) {
      if (snippets.length >= 3) break;
      const text = el.textContent ?? "";
      if (text.length > 160 || !this.pricePattern.test(text)) continue;
      if (Array.from(el.children).some((c) => this.pricePattern.test(c.textContent ?? ""))) continue; // want the deepest match
      const anchor = el.parentElement && el.parentElement !== root ? el.parentElement : el;
      if (seen.has(anchor)) continue;
      seen.add(anchor);
      snippets.push(anchor.outerHTML.replace(/\s+/g, " ").replace(/> </g, "><").slice(0, 500));
    }
    return snippets.join("");
  }

  private prune(node: Element): void {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.COMMENT_NODE) {
        node.removeChild(child);
      } else if (child.nodeType === Node.TEXT_NODE) {
        const text = (child.textContent ?? "").replace(/\s+/g, " ").trim();
        if (text === "") node.removeChild(child);
        else child.textContent = text.slice(0, this.options.maxTextPerNode);
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as Element;
        if (DROP_TAGS.has(el.tagName.toUpperCase())) {
          node.removeChild(el);
        } else {
          this.cleanAttributes(el);
          this.prune(el);
        }
      }
    }
  }

  /**
   * Never cuts a value mid-token: the LLM writes selectors from what it sees, so a clipped
   * class or attribute value becomes a selector that matches nothing on the live page.
   */
  private cleanAttributes(el: Element): void {
    for (const attr of Array.from(el.attributes)) {
      const keep = KEEP_ATTRS.has(attr.name) || attr.name.startsWith("data-") || attr.name.startsWith("aria-");
      if (!keep || attr.name === "style") {
        el.removeAttribute(attr.name);
      } else if (attr.name === "class") {
        const classes = this.wholeTokens(attr.value);
        if (classes === "") el.removeAttribute("class");
        else el.setAttribute("class", classes);
      } else if (attr.name === "href") {
        // Links can carry search details in their query (Sunweb: travellers' birthdates): the AI sees at most the
        // path, and an over-long one as href="", so it still knows which element is the link.
        const path = linkPath(attr.value);
        el.setAttribute("href", path.length > this.options.maxAttrChars ? "" : path);
      } else if (attr.value.length > this.options.maxAttrChars && !TEST_ID_ATTRS.has(attr.name)) {
        el.removeAttribute(attr.name);
      }
    }
  }

  /** Keeps whole class names, in order, while they fit the budget (always at least the first). */
  private wholeTokens(value: string): string {
    const kept: string[] = [];
    let length = 0;
    for (const token of value.split(/\s+/).filter((t) => t !== "")) {
      const next = length + (kept.length > 0 ? 1 : 0) + token.length;
      if (kept.length > 0 && next > this.options.maxAttrChars) break;
      kept.push(token);
      length = next;
    }
    return kept.join(" ");
  }
}

/** The path of a link without its query string or fragment ("javascript:" and the like are kept as they are). */
function linkPath(href: string): string {
  return /^[a-z][a-z0-9+.-]*:(?!\/\/)/i.test(href) ? href : href.split(/[?#]/)[0] ?? "";
}
