import { describe, expect, it } from "vitest";
import { CardFinder } from "../src/dom/cardFinder";
import { PageSampler } from "../src/dom/pageSampler";
import { DomReducer } from "../src/dom/reducer";
import { SchemaExtractor, findImageUrl } from "../src/schema/extractor";
import { SchemaValidator } from "../src/schema/validator";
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

describe("listing photos", () => {
  const card = (html: string): Element => parse(`<article>${html}</article>`).body.firstElementChild as Element;

  it("finds lazy-loaded, srcset and relative images, skipping data URIs and non-https", () => {
    expect(findImageUrl(card('<img src="data:image/gif;base64,AAAA" data-src="https://cdn.test/a.jpg">'))).toBe("https://cdn.test/a.jpg");
    expect(findImageUrl(card('<img srcset="https://cdn.test/b.jpg 1x, https://cdn.test/b2.jpg 2x">'))).toBe("https://cdn.test/b2.jpg");
    expect(findImageUrl(card('<picture><source srcset="https://cdn.test/c.webp 400w"><img></picture>'))).toBe("https://cdn.test/c.webp");
    expect(findImageUrl(card('<img src="http://insecure.test/d.jpg">'))).toBeNull();
    expect(findImageUrl(card('<img src="data:image/gif;base64,AAAA">'))).toBeNull();
    expect(findImageUrl(card("<p>no image</p>"))).toBeNull();
  });

  it("skips lazy-load placeholders and takes the widest source (Sunweb-style double <img>)", () => {
    const html = `<img class="_4zOhMq_lazyImagePlaceholder _4zOhMq_lazyImage" src="https://cdn.test/blur-20.jpg">
      <img class="_4zOhMq_image _4zOhMq_imageLoaded" src="https://cdn.test/photo-320.jpg"
           srcset="https://cdn.test/photo-320.jpg 320w, https://cdn.test/photo-1280.jpg 1280w, https://cdn.test/photo-640.jpg 640w">`;
    expect(findImageUrl(card(html))).toBe("https://cdn.test/photo-1280.jpg");
    expect(findImageUrl(card('<img src="https://cdn.test/tiny.jpg" data-src="https://cdn.test/real.jpg">'))).toBe("https://cdn.test/real.jpg"); // lazy-load libraries keep the real URL in data-src
    expect(findImageUrl(card('<img class="lazy-placeholder" src="https://cdn.test/blur.jpg" data-src="https://cdn.test/real.jpg">'))).toBe("https://cdn.test/real.jpg");
    expect(findImageUrl(card('<img srcset="https://cdn.test/a.jpg 1x, https://cdn.test/a2.jpg 2x">'))).toBe("https://cdn.test/a2.jpg");
  });

  it("attaches the photo to extracted listings but keeps it out of the AI prompt fields", () => {
    const doc = parse(`<div>${productCard("", "A", 5).replace("<h3", '<img src="https://cdn.test/a.jpg"><h3')}${productCard("", "B", 6)}</div>`);
    const schema = new SchemaValidator().parse({ card: '[data-qa="product-card"]', fields: { name: "h3", price: ".Price_amount__z" } });
    const result = new SchemaExtractor().extract(doc, schema);
    expect(result.listings[0]?.imageUrl).toBe("https://cdn.test/a.jpg");
    expect(result.listings[1]?.imageUrl).toBeUndefined();
    expect(result.listings[0]?.extras).toEqual({});
  });
});

describe("DomReducer keeps the price when a bloated card is clipped", () => {
  it("appends the price area after the truncation marker", () => {
    const bloat = "<p>flight details and gallery markup</p>".repeat(400);
    const doc = parse(
      `<section data-test-id="hotel-card"><h3>Hotel</h3>${bloat}<div class="price"><span>£</span><span data-test-id="price-amount">1080</span><span>pp</span></div></section>`,
    );
    const out = new DomReducer({ maxChars: 2000, maxTextPerNode: 120, maxAttrChars: 80 }).reduce(doc.body.firstElementChild as Element);
    expect(out.length).toBeLessThanOrEqual(2100);
    expect(out).toContain("…[truncated]<!-- price areas -->");
    expect(out).toContain('data-test-id="price-amount">1080');
  });

  it("is unchanged for cards that fit", () => {
    const doc = parse(`<div><span>£10</span></div>`);
    expect(new DomReducer().reduce(doc.body.firstElementChild as Element)).toBe("<div><span>£10</span></div>");
  });
});
