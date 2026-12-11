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
    expect(sample?.sampleHtml).not.toContain("Hotel Le Beau Soleil"); // only first two cards sent
    expect(sample?.sampleHtml.length).toBeLessThan(6500);
  });
});
