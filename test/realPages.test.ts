import { describe, expect, it } from "vitest";
import { CardFinder } from "../src/dom/cardFinder";
import { PageSampler } from "../src/dom/pageSampler";
import { DomReducer } from "../src/dom/reducer";
import { assessExtraction } from "../src/schema/discovery";
import { SchemaExtractor } from "../src/schema/extractor";
import { SchemaValidator } from "../src/schema/validator";
import { loadFixture } from "./helpers";
import { withSiteLiftPass } from "../src/pass/liftPass";
import type { PriceTerms } from "../src/schema/priceTerms";

/**
 * Regression tests on real listing HTML from Matt's debug reports (see the comment at the top of each
 * fixture). Each runs the whole local pipeline the extension uses on a live page:
 * CardFinder -> PageSampler (what the AI sees) -> SchemaExtractor with the schema the AI really produced.
 * If a change to card finding, sampling or extraction would break one of these sites, this fails.
 */
const validator = new SchemaValidator();
const sampler = new PageSampler(new CardFinder(), new DomReducer());

/** The schema Gemini learned for Sunweb, copied from the 0.2.1 debug report's cached-schema-check event. */
export const SUNWEB_SCHEMA = validator.parse({
  card: '[data-qa="product-card"]',
  fields: {
    board: { selector: ".ProductCard__PackageBlockWrapper-sc-5e5497c3-5 > div:nth-child(2)" },
    dates: { selector: ".ProductCard__PackageBlockWrapper-sc-5e5497c3-5 > div:nth-child(1)" },
    location: { selector: ".ProductCard__TextsWrapper-sc-5e5497c3-3 > span.uds_typography_42NyF.uds_bodySRegularFlat_24rLl span" },
    name: { selector: ".ProductCard__TextsWrapper-sc-5e5497c3-3 > span.uds_typography_42NyF.uds_bodyMRegularSnug_Is276" },
    price: { selector: "[data-qa-price-value]" },
    rating: { selector: ".ScoresRatings__UserRatingWrapper-sc-8085a599-1 span.uds_badge_viR1-" },
  },
});

/** The schema learned for Igluski, from the 0.2.5 debug report. */
export const IGLUSKI_SCHEMA = validator.parse({
  card: "div.search-results",
  fields: {
    board: { selector: ".search-result__board" },
    dates: { selector: ".search-result__date" },
    flight_origin: { selector: ".search-result__from" },
    location: { selector: ".search-result__location" },
    name: { selector: ".search-result__title" },
    nights: { selector: ".search-result__nights" },
    price: { selector: ".search-results__price-now" },
    rating: { selector: ".faceted-search__rating-wrapper", attribute: "title" },
  },
});

/** The Crystal Ski schema from the existing 0.2.8 regression test (built from the real 0.2.5 report). */
export const CRYSTAL_SCHEMA = validator.parse({
  card: '[data-test-id="hotel-card"]',
  fields: {
    name: '[data-test-id="hotel-name"]',
    location: ".ResultsListItem__location span",
    price: { selector: '[data-test-id="price-amount"]' },
    dates: '.ResultsListItem__hotelExtrasItems li[aria-label="duration"] span:nth-child(2)',
    board: '.ResultsListItem__hotelExtrasItems li[aria-label="board basis"] span:nth-child(2)',
  },
});

describe("Sunweb (real cards, debug report 0.2.1)", () => {
  const doc = loadFixture("sunweb-real.html");
  const url = new URL("https://www.sunweb.co.uk/ski/search?DepartureDate[]=2027-03-13&Duration[]=8&limit=10&offset=0");

  it("CardFinder finds exactly the product cards", () => {
    const group = new CardFinder().find(doc.body);
    expect(group?.cards).toHaveLength(2);
    expect(group?.cards.every((c) => c.getAttribute("data-qa") === "product-card")).toBe(true);
  });

  it("samples both cards with the stable test-id hint the AI was given", () => {
    const sample = sampler.sample(doc, url);
    expect(sample?.cardCount).toBe(2);
    expect(sample?.cardHint).toBe('[data-qa="product-card"]');
    expect(sample?.pathKey).toBe("/ski/search");
    expect(sample?.url).toBe("https://www.sunweb.co.uk/ski/search"); // no query string goes to the AI
    expect(sample?.sampleHtml).toContain("Les Chalets du Thabor");
    expect(sample?.sampleHtml).toContain("£448");
    expect(sample?.sensitive).toBeUndefined();
  });

  // The live page gave board "Self-catering, 2 Persons"; the reduced sample lost the separator node, hence no space.
  it("extracts the same listings the live page gave", () => {
    const result = new SchemaExtractor().extract(doc, SUNWEB_SCHEMA);
    expect(assessExtraction(result, 2)).toBeNull();
    expect(result.listings.map(({ terms: _t, ...l }) => l)).toEqual([
      { name: "Les Chalets du Thabor", location: "Valfréjus, Valfréjus, France", dates: "Sat 13 Mar | 8 days",
        board: "Self-catering,2 Persons", priceText: "£457", price: 457, currency: "GBP", extras: { rating: "7" },
        guestRating: { value: 7, scale: 10, from: "card" } },
      { name: "Résidence les Chalets de la Ramoure - Special prices", location: "Valfréjus, Valfréjus, France",
        dates: "Sat 20 Mar | 8 days", board: "Self-catering,2 Persons", priceText: "£448", price: 448, currency: "GBP",
        extras: { rating: "7.5" }, guestRating: { value: 7.5, scale: 10, from: "card" } },
    ]);
  });

  it("reads typed price terms: per person for 2, 7 nights, self-catering, lift pass included, flights unknown", () => {
    const [first, second] = new SchemaExtractor().extract(doc, SUNWEB_SCHEMA).listings;
    expect(first?.terms).toEqual({
      basis: "per-person", currency: "GBP", partySize: 2, perPerson: 457, total: 914,
      flightsIncluded: null, liftPassIncluded: true, board: "self-catering", nights: 7,
    });
    // The struck-through £498.00 and the -£50 tag must not leak into the amounts.
    expect(second?.terms).toMatchObject({ basis: "per-person", perPerson: 448, total: 896 });
  });
});

describe("Igluski (real cards, debug report 0.2.5)", () => {
  const doc = loadFixture("igluski-real.html");

  it("CardFinder finds the three result rows, not the pop-up price boxes inside them", () => {
    const group = new CardFinder().find(doc.body);
    expect(group?.cards).toHaveLength(3);
    expect(group?.cards.every((c) => c.classList.contains("search-results"))).toBe(true);
  });

  it("samples with the div.search-results hint", () => {
    const sample = sampler.sample(doc, new URL("https://www.igluski.com/ski-holidays"));
    expect(sample?.cardCount).toBe(3);
    expect(sample?.cardHint).toBe("div.search-results");
  });

  it("extracts current (not 'Was') prices and the report's fields", () => {
    const result = new SchemaExtractor().extract(doc, IGLUSKI_SCHEMA);
    expect(assessExtraction(result, 3)).toBeNull();
    expect(result.listings.map((l) => [l.name, l.location, l.price, l.board, l.extras["rating"]])).toEqual([
      ["Residence Le Grand Panorama I", "Valloire/Valmeinier, France", 642, "Self catered", "Star review 3 out of 5"],
      ["Residence Les Balcons d'Aurea", "Auris en Oisans, France", 683, "Self catered", "Star review 3 out of 5"],
      ["Chalet du Lys", "Gressoney, Italy", 686, "Half board", "Star review 4 out of 5"],
    ]);
  });

  it("reads typed price terms: pp based on 2 sharing, flights included, board and nights", () => {
    const listings = new SchemaExtractor().extract(doc, IGLUSKI_SCHEMA).listings;
    expect(listings[0]?.terms).toMatchObject({
      basis: "per-person", partySize: 2, perPerson: 642, total: 1284, flightsIncluded: true, board: "self-catering", nights: 7,
    });
    expect(listings[2]?.terms?.board).toBe("half-board");
  });
});

describe("Crystal Ski (real cards, debug report 0.2.5)", () => {
  const doc = loadFixture("crystalski-real.html");

  it("goes CardFinder -> sample -> extract on the real cards", () => {
    const group = new CardFinder().find(doc.body);
    expect(group?.cards).toHaveLength(2);
    const sample = sampler.sample(doc, new URL("https://www.crystalski.co.uk/ski-holidays/search"));
    expect(sample?.cardCount).toBe(2);
    expect(sample?.sampleHtml).toContain("Banyan Hotel");
    const result = new SchemaExtractor().extract(doc, CRYSTAL_SCHEMA);
    expect(assessExtraction(result, sample?.cardCount ?? 0)).toBeNull();
    expect(result.listings[0]).toMatchObject({ name: "Banyan Hotel", price: 1080, currency: "GBP" });
  });
});

describe("ski pass on real pages", () => {
  const silentCards = (fixture: string, schema: typeof SUNWEB_SCHEMA) =>
    new SchemaExtractor().extract(loadFixture(fixture), schema).listings.map((l) => l.terms?.liftPassIncluded ?? null);

  it("reads Sunweb's 'lift pass included' from the card text", () => {
    expect(silentCards("sunweb-real.html", SUNWEB_SCHEMA).every((x) => x === true)).toBe(true);
  });

  it("finds nothing on Iglu and Crystal cards, so the site's standard terms fill it in as 'not included'", () => {
    for (const [fixture, schema, host] of [
      ["igluski-real.html", IGLUSKI_SCHEMA, "www.igluski.com"],
      ["crystalski-real.html", CRYSTAL_SCHEMA, "www.crystalski.co.uk"],
    ] as const) {
      const listings = new SchemaExtractor().extract(loadFixture(fixture), schema).listings;
      expect(listings.length).toBeGreaterThan(0);
      for (const l of listings) {
        expect(l.terms?.liftPassIncluded).toBeNull();
        expect(withSiteLiftPass(l.terms as PriceTerms, host)).toMatchObject({ liftPassIncluded: false, liftPassSource: "site" });
      }
    }
  });
});
