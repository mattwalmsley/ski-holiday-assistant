import { describe, expect, it } from "vitest";
import { dealHref, findDealUrl, normaliseDealUrl } from "../src/dom/dealLink";
import { DomReducer } from "../src/dom/reducer";
import { SchemaExtractor } from "../src/schema/extractor";
import { SchemaValidator } from "../src/schema/validator";
import { dealsFromReport } from "../src/deals/deals";
import { PinnedStore, pinFromDeal, pinFromListing } from "../src/pinned/pinned";
import { pinsCsv, summaryText } from "../src/pinned/export";
import { DEFAULT_WEIGHTS } from "../src/compare/ratings";
import { englishTranslator } from "../src/i18n/english";
import type { AnalysisReport, Listing } from "../src/types";
import { loadFixture } from "./helpers";
import { SUNWEB_SCHEMA } from "./realPages.test";

const validator = new SchemaValidator();

/** Real-page fixtures were reduced by DomReducer, which drops long hrefs; put back links the live pages carry. */
function withBase(doc: Document, href: string): Document {
  const base = doc.createElement("base");
  base.href = href;
  doc.head.append(base);
  return doc;
}

describe("deal links on real cards (hrefs restored as on the live page)", () => {
  it("Sunweb: the overlay link labelled with the hotel name, not the photo carousel", () => {
    const doc = withBase(loadFixture("sunweb-real.html"), "https://www.sunweb.co.uk/ski/search?DepartureDate[]=2027-03-13");
    const cards = Array.from(doc.querySelectorAll('[data-qa="product-card"]'));
    cards.forEach((card, i) => {
      for (const slide of Array.from(card.querySelectorAll('a[aria-hidden="true"]'))) slide.setAttribute("href", `/ski/france/photos/${i}`);
      card.querySelector("a.OverlayLink-sc-736a4740-0")?.setAttribute("href", `/ski/france/valfrejus/hotel-${i}?DepartureDate=2027-03-13&Duration=8`);
    });
    const { listings } = new SchemaExtractor().extract(doc, SUNWEB_SCHEMA);
    expect(listings.map((l) => l.detailUrl)).toEqual([
      "https://www.sunweb.co.uk/ski/france/valfrejus/hotel-0?DepartureDate=2027-03-13&Duration=8",
      "https://www.sunweb.co.uk/ski/france/valfrejus/hotel-1?DepartureDate=2027-03-13&Duration=8",
    ]);
  });

  it("Crystal Ski: the hotel-name link, ignoring javascript: gallery buttons", () => {
    const doc = withBase(loadFixture("crystalski-real.html"), "https://www.crystalski.co.uk/ski-holidays/search/");
    doc.querySelectorAll('[data-test-id="hotel-name"]').forEach((a, i) => a.setAttribute("href", `/ski-holidays/hotel-${i}/`));
    const schema = validator.parse({
      card: '[data-test-id="hotel-card"]',
      fields: { name: '[data-test-id="hotel-name"]', price: { selector: '[data-test-id="price-amount"]' } },
    });
    const { listings } = new SchemaExtractor().extract(doc, schema);
    expect(listings[0]?.detailUrl).toBe("https://www.crystalski.co.uk/ski-holidays/hotel-0/");
    expect(listings[1]?.detailUrl).toBe("https://www.crystalski.co.uk/ski-holidays/hotel-1/");
  });

  it("Igluski: the details link that wraps the photo and name", () => {
    const doc = withBase(loadFixture("igluski-real.html"), "https://www.igluski.com/search-results");
    doc.querySelectorAll("a.search-results__link").forEach((a, i) => a.setAttribute("href", `/ski-holidays/france/valloire/residence-${i}`));
    doc.querySelectorAll("a.search-page-btns").forEach((a) => a.setAttribute("href", "/search?edit=1"));
    const schema = validator.parse({
      card: "div.search-results",
      fields: { name: ".search-result__title", price: ".search-results__price-now" },
    });
    const { listings } = new SchemaExtractor().extract(doc, schema);
    expect(listings.length).toBeGreaterThan(0);
    listings.forEach((l, i) => expect(l.detailUrl).toBe(`https://www.igluski.com/ski-holidays/france/valloire/residence-${i}`));
  });

  it("the real fixtures as reduced have no link at all: no detailUrl is invented", () => {
    const doc = withBase(loadFixture("sunweb-real.html"), "https://www.sunweb.co.uk/ski/search");
    const { listings } = new SchemaExtractor().extract(doc, SUNWEB_SCHEMA);
    expect(listings.every((l) => l.detailUrl === undefined)).toBe(true);
  });
});

function card(html: string, base = "https://www.example-ski.com/results?page=2"): Element {
  const doc = new DOMParser().parseFromString(`<html><head><base href="${base}"></head><body>${html}</body></html>`, "text/html");
  return doc.querySelector(".card") as Element;
}

describe("findDealUrl", () => {
  it("prefers the link on the name over reviews, maps, flights and in-page anchors", () => {
    const c = card(`<div class="card">
      <a href="#top">Top</a><a href="javascript:void(0)">Gallery</a><a href="/hotel/alpina/reviews">212 reviews</a>
      <a href="/map?h=alpina">Map</a><a href="/flights/LGW">Flights</a>
      <h3><a href="/hotel/alpina?d=2027-03-13">Hotel Alpina</a></h3><a href="/hotel/alpina?d=2027-03-13&book=1">View deal</a></div>`);
    expect(findDealUrl(c, "Hotel Alpina")).toBe("https://www.example-ski.com/hotel/alpina?d=2027-03-13");
  });

  it("uses the whole-card link when the card sits inside one", () => {
    const c = card(`<a href="/deal/42"><div class="card"><span>Chalet Neige</span></div></a>`);
    expect(findDealUrl(c, "Chalet Neige")).toBe("https://www.example-ski.com/deal/42");
  });

  it("takes a View/Details button when the name is not a link", () => {
    const c = card(`<div class="card"><h3>Chalet Neige</h3><a href="/legal">Terms</a><a href="/deal/77">View details</a></div>`);
    expect(findDealUrl(c, "Chalet Neige")).toBe("https://www.example-ski.com/deal/77");
  });

  it("falls back to the link the AI learned when no link names the deal", () => {
    const c = card(`<div class="card"><h3>Chalet Neige</h3><a href="/legal">Terms</a><span class="go"><a href="/deal/9">→</a></span></div>`);
    expect(findDealUrl(c, "Chalet Neige", { selector: ".go a", attribute: "href" })).toBe("https://www.example-ski.com/deal/9");
    expect(findDealUrl(c, "Chalet Neige")).toBe("https://www.example-ski.com/legal"); // without it: the first plain link
  });

  it("reads data-href on click-only cards", () => {
    const c = card(`<div class="card"><h3 data-href="/deal/5">Chalet Neige</h3></div>`);
    expect(findDealUrl(c, "Chalet Neige")).toBe("https://www.example-ski.com/deal/5");
  });

  it("skips reviews, maps and checkout reached through the query string", () => {
    const c = card(`<div class="card"><h3>Chalet Neige</h3><a href="/hotel/9?tab=reviews">Reviews</a><a href="/go?step=checkout">Book</a><a href="/hotel/9?d=2027-03-13">More info</a></div>`);
    expect(findDealUrl(c, "Chalet Neige")).toBe("https://www.example-ski.com/hotel/9?d=2027-03-13");
  });

  it("returns null when the card has no usable link", () => {
    expect(findDealUrl(card(`<div class="card"><a href="javascript:go()">Chalet</a><a href="#x">More</a></div>`), "Chalet")).toBeNull();
  });
});

describe("normaliseDealUrl and dealHref", () => {
  const page = "https://www.example-ski.com/results?page=2";
  it("resolves relative links and refuses non-web schemes and same-page anchors", () => {
    expect(normaliseDealUrl("/deal/1", page)).toBe("https://www.example-ski.com/deal/1");
    expect(normaliseDealUrl("//cdn.example.com/x", page)).toBe("https://cdn.example.com/x");
    expect(normaliseDealUrl("mailto:a@b.c", page)).toBeNull();
    expect(normaliseDealUrl("javascript:alert(1)", page)).toBeNull();
    expect(normaliseDealUrl("?page=2#card-3", page)).toBeNull();
    expect(normaliseDealUrl(`/x?${"a".repeat(2100)}`, page)).toBeNull();
  });

  it("links to the deal page when known, else to the results page scrolled to the deal name", () => {
    expect(dealHref("https://www.example-ski.com/deal/1", page, "Hotel Alpina")).toBe("https://www.example-ski.com/deal/1");
    expect(dealHref(undefined, page, "Hotel Alpina - 4*")).toBe("https://www.example-ski.com/results?page=2#:~:text=Hotel%20Alpina%20%2D%204*");
    expect(dealHref(undefined, "https://www.example-ski.com/app#/results", "Alpina")).toBe("https://www.example-ski.com/app#/results:~:text=Alpina");
    expect(dealHref("javascript:alert(1)", "javascript:alert(2)", "x")).toBeNull();
  });
});

describe("the learned link field", () => {
  it("is accepted next to five extras and never ends up in extras (which the AI reads)", () => {
    const schema = validator.parse({
      card: ".card",
      fields: {
        name: "h3", price: ".p", location: ".l", dates: ".d", board: ".b",
        a: ".a", b: ".b", c: ".c", d: ".d", e: ".e", link: { selector: "a.go", attribute: "href" },
      },
    });
    const doc = new DOMParser().parseFromString(
      `<html><head><base href="https://www.example-ski.com/r"></head><body><div class="card"><h3>X</h3><span class="p">£500</span><a class="go" href="/deal/1">→</a></div></body></html>`,
      "text/html",
    );
    const [listing] = new SchemaExtractor().extract(doc, schema).listings;
    expect(listing?.detailUrl).toBe("https://www.example-ski.com/deal/1");
    expect(listing?.extras).not.toHaveProperty("link");
  });

  it("the reducer keeps long hrefs as empty attributes, so the AI still sees which element is the link", () => {
    const doc = new DOMParser().parseFromString(
      `<div><a class="go" href="/deal/${"x".repeat(200)}">View</a><a href="/short?Participants[0][]=1990-01-01#x">S</a><a href="javascript:void(0)">G</a></div>`,
      "text/html",
    );
    const out = new DomReducer().reduce(doc.body.firstElementChild as Element);
    expect(out).toContain('<a class="go" href="">View</a>');
    expect(out).toContain('href="/short"'); // the path only: search details in the query never reach the AI
    expect(out).not.toContain("1990");
    expect(out).toContain('href="javascript:void(0)"');
  });
});

const listing = (name: string, detailUrl?: string): Listing => ({
  name, location: "Tignes", dates: "Sat 13 Mar", board: null, priceText: "£500", price: 500, currency: "GBP", extras: {},
  ...(detailUrl ? { detailUrl } : {}),
});

function report(listings: Listing[]): AnalysisReport {
  return {
    summary: "", listings, climate: [], month: 3, notes: [],
    verdicts: listings.map((_, index) => ({ index, snowScore: 7, confidence: "medium" as const, reasoning: "", valueNotes: "", redFlags: [] })),
  };
}

describe("Top 5, pins and exports carry the deal link", () => {
  const page = "https://www.example-ski.com/results";
  const r = report([listing("Hotel Alpina", "https://www.example-ski.com/deal/1"), listing("Chalet Neige")]);

  it("deals and pins keep the deal's own page next to the results page", () => {
    const [withLink, without] = dealsFromReport(r, page);
    expect(withLink?.dealUrl).toBe("https://www.example-ski.com/deal/1");
    expect(withLink?.pageUrl).toBe(page);
    expect(without?.dealUrl).toBeUndefined();
    expect(pinFromDeal(withLink!, DEFAULT_WEIGHTS).dealUrl).toBe("https://www.example-ski.com/deal/1");
    expect(pinFromListing(r, 0, page, DEFAULT_WEIGHTS)?.dealUrl).toBe("https://www.example-ski.com/deal/1");
  });

  it("stored pins keep only http(s) deal links", async () => {
    const data = new Map<string, unknown>();
    const store = new PinnedStore({
      get: async (k) => ({ [k]: data.get(k) }), set: async (items) => { for (const [k, v] of Object.entries(items)) data.set(k, v); }, remove: async (k) => void data.delete(k),
    });
    const good = pinFromListing(r, 0, page, DEFAULT_WEIGHTS)!;
    await store.add(good);
    await store.add({ ...pinFromListing(r, 1, page, DEFAULT_WEIGHTS)!, dealUrl: "javascript:alert(1)" });
    const all = await store.all();
    expect(all.find((p) => p.name === "Hotel Alpina")?.dealUrl).toBe("https://www.example-ski.com/deal/1");
    expect(all.find((p) => p.name === "Chalet Neige")?.dealUrl).toBeUndefined();
  });

  it("the copied summary and CSV link to the deal page when known", () => {
    const pins = [pinFromListing(r, 0, page, DEFAULT_WEIGHTS)!, pinFromListing(r, 1, page, DEFAULT_WEIGHTS)!];
    const tr = englishTranslator();
    const text = summaryText(pins, DEFAULT_WEIGHTS, tr, (iso: string) => iso);
    expect(text).toContain("https://www.example-ski.com/deal/1");
    expect(text).toContain(page);
    expect(pinsCsv(pins, DEFAULT_WEIGHTS, tr)).toContain("https://www.example-ski.com/deal/1");
  });
});
