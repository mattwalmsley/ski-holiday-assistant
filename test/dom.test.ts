import { describe, expect, it } from "vitest";
import { CardFinder } from "../src/dom/cardFinder";
import { PageSampler } from "../src/dom/pageSampler";
import { DomReducer } from "../src/dom/reducer";
import { loadFixture } from "./helpers";

describe("CardFinder", () => {
  it("finds the repeated priced cards and ignores the filter rows", () => {
    const doc = loadFixture("sunweb-like.html");
    const group = new CardFinder().find(doc.body);
    expect(group).not.toBeNull();
    expect(group?.cards).toHaveLength(4);
    expect(group?.cards.every((c) => c.classList.contains("result-card"))).toBe(true);
  });

  it("returns null when there are no priced repeated blocks", () => {
    const doc = new DOMParser().parseFromString("<ul><li>a</li><li>b</li><li>c</li></ul>", "text/html");
    expect(new CardFinder().find(doc.body)).toBeNull();
  });
});

describe("DomReducer", () => {
  it("drops scripts, styles, inline style and long attributes but keeps structure", () => {
    const doc = new DOMParser().parseFromString(
      `<div class="c" style="color:red" onclick="evil()" data-x="1"><script>bad()</script><svg><path/></svg>
       <span class="price">£10</span><!-- hi --></div>`,
      "text/html",
    );
    const out = new DomReducer().reduce(doc.body.firstElementChild as Element);
    expect(out).toContain('class="price"');
    expect(out).toContain("£10");
    expect(out).not.toMatch(/script|svg|style=|onclick|<!--/);
  });

  it("truncates to the character budget", () => {
    const doc = new DOMParser().parseFromString(`<div>${"<p>word word word</p>".repeat(1000)}</div>`, "text/html");
    const out = new DomReducer({ maxChars: 500, maxTextPerNode: 50, maxAttrChars: 50 }).reduce(
      doc.body.firstElementChild as Element,
    );
    expect(out.length).toBeLessThan(540);
    expect(out.endsWith("[truncated]")).toBe(true);
  });
});

describe("PageSampler", () => {
  it("produces a compact sample with a normalised path key", () => {
    const doc = loadFixture("sunweb-like.html");
    const sample = new PageSampler(new CardFinder(), new DomReducer()).sample(
      doc,
      new URL("https://www.sunweb.co.uk/ski-holidays/valfrejus/12345?x=1"),
    );
    expect(sample?.cardCount).toBe(4);
    expect(sample?.pathKey).toBe("/ski-holidays/valfrejus/:id");
    expect(sample?.sampleHtml).toContain("Les Chalets du Thabor");
    expect(sample?.sampleHtml).toContain("Hotel Le Beau Soleil"); // first three cards sent
    expect(sample?.sampleHtml).not.toContain("Hauts de Comborci"); // the fourth is not
    expect(sample?.sampleHtml.length).toBeLessThan(9000);
    expect(sample?.cardHint).toBe("article.result-card");
  });
});

const LONG_CLASSES = "ProductCard_root__a1B2c ProductCard_highlighted__x9Y8z flex flex-col rounded-lg shadow-md md:flex-row bg-white";
const productCard = (modifier: string, name: string, price: number): string =>
  `<article class="${LONG_CLASSES}${modifier}" data-qa="product-card"><h3 class="ProductCard_title__q1">${name}</h3>` +
  `<span class="Price_amount__z">£${price}</span></article>`;
const parse = (html: string): Document => new DOMParser().parseFromString(html, "text/html");

describe("regressions: long class lists and modifier classes (Sunweb-style markup)", () => {
  it("DomReducer never cuts a class name in half", () => {
    const doc = parse(productCard("", "Hotel A", 599));
    const out = new DomReducer().reduce(doc.body.firstElementChild as Element);
    const classes = (/<article class="([^"]*)"/.exec(out)?.[1] ?? "").split(" ");
    expect(classes.length).toBeGreaterThan(1);
    for (const cls of classes) expect(LONG_CLASSES.split(" ")).toContain(cls);
  });

  it("DomReducer keeps test ids whole and drops other over-long attribute values", () => {
    const long = "x".repeat(300);
    const doc = parse(`<div data-qa="${long}" data-other="${long}" href="${long}">£1</div>`);
    const out = new DomReducer().reduce(doc.body.firstElementChild as Element);
    expect(out).toContain(`data-qa="${long}"`);
    expect(out).not.toContain("data-other");
  });

  it("CardFinder keeps cards that carry extra modifier classes in one group", () => {
    const html = `<div>${productCard("", "A", 1)}${productCard(" is-promoted", "B", 2)}${productCard(" is-soldout", "C", 3)}${productCard("", "D", 4)}${productCard(" is-promoted", "E", 5)}</div>`;
    const group = new CardFinder().find(parse(html).body);
    expect(group?.cards.map((c) => c.querySelector("h3")?.textContent)).toEqual(["A", "B", "C", "D", "E"]);
  });

  it("CardFinder does not merge different components that share a tag", () => {
    const promo = `<article class="promo-banner" data-qa="promo">£10 off</article>`;
    const html = `<div>${promo}${productCard("", "A", 1)}${productCard("", "B", 2)}${promo}</div>`;
    const group = new CardFinder().find(parse(html).body);
    expect(group?.cards).toHaveLength(2);
  });

  it("PageSampler offers the data-qa selector that matches every card", () => {
    const html = `<div>${productCard("", "A", 1)}${productCard(" is-promoted", "B", 2)}${productCard("", "C", 3)}</div>`;
    const sample = new PageSampler(new CardFinder(), new DomReducer()).sample(parse(html), new URL("https://x.test/ski/search"));
    expect(sample?.cardCount).toBe(3);
    expect(sample?.cardHint).toBe('[data-qa="product-card"]');
    expect(parse(html).querySelectorAll(sample?.cardHint ?? "").length).toBe(3);
  });
});
