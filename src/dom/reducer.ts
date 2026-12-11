export interface ReducerOptions {
  readonly maxChars: number;
  readonly maxTextPerNode: number;
  readonly maxAttrChars: number;
}

const DROP_TAGS: ReadonlySet<string> = new Set([
  "SCRIPT", "STYLE", "SVG", "NOSCRIPT", "LINK", "META", "IFRAME", "CANVAS", "VIDEO", "AUDIO", "PICTURE", "SOURCE",
]);
const KEEP_ATTRS: ReadonlySet<string> = new Set(["class", "id", "alt", "title", "href", "role", "datetime", "itemprop"]);

/** Shrinks a DOM subtree to the structure an LLM needs to write selectors. */
export class DomReducer {
  constructor(
    private readonly options: ReducerOptions = { maxChars: 10000, maxTextPerNode: 120, maxAttrChars: 80 },
  ) {}

  reduce(element: Element): string {
    const clone = element.cloneNode(true) as Element;
    this.cleanAttributes(clone);
    this.prune(clone);
    const html = clone.outerHTML.replace(/\s+/g, " ").replace(/> </g, "><").trim();
    return html.length > this.options.maxChars ? `${html.slice(0, this.options.maxChars)}…[truncated]` : html;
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

  private cleanAttributes(el: Element): void {
    for (const attr of Array.from(el.attributes)) {
      const keep = KEEP_ATTRS.has(attr.name) || attr.name.startsWith("data-") || attr.name.startsWith("aria-");
      if (!keep || attr.name === "style") el.removeAttribute(attr.name);
      else if (attr.value.length > this.options.maxAttrChars) {
        el.setAttribute(attr.name, attr.value.slice(0, this.options.maxAttrChars));
      }
    }
  }
}
