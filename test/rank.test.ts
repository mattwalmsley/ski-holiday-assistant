import { describe, expect, it } from "vitest";
import { DEFAULT_WEIGHTS, ratingsFor, type Weights } from "../src/compare/ratings";
import { compareRank, overallScore, rankOrder, scoreText } from "../src/compare/rank";
import { dealsFromReport, topDeals } from "../src/deals/deals";
import { englishTranslator } from "../src/i18n/english";
import { LocaleFormat } from "../src/i18n/format";
import { pinsFromDeals } from "../src/map/pins";
import { buildComparison } from "../src/pinned/compare";
import { pinsCsv, summaryText } from "../src/pinned/export";
import { overallLabel, pinFromDeal, pinFromListing, pinnedScore, type PinnedDeal } from "../src/pinned/pinned";
import type { AnalysisReport, Listing } from "../src/types";

const URL_ = "https://www.sunweb.co.uk/ski/search?x=1";
const listing = (name: string, price: number): Listing => ({
  name, location: "Les Deux Alpes, France", dates: "Sun 18 Apr", board: null, priceText: `£${price}`, price, currency: "GBP", extras: {},
});

/**
 * Reproduces the reported mismatch: "Aiguille" has perfect snow (5/5) but only middling value and inclusions,
 * so its results card says 3.8 while the old Top 5 showed "5/5" and ranked it on snow x price.
 */
const report: AnalysisReport = {
  summary: "", month: 4, notes: [],
  climate: [{ resort: "Les Deux Alpes, France", latitude: 45, longitude: 6.1, elevationM: 1650, month: 4, years: [] }],
  listings: [listing("Aiguille", 457), listing("Budget", 300), listing("Luxe", 900), listing("Twin", 457)],
  verdicts: [
    { index: 0, snowScore: 10, confidence: "high", reasoning: "", valueNotes: "", redFlags: [], convenience: 3, inclusions: 3 },
    { index: 1, snowScore: 6, confidence: "high", reasoning: "", valueNotes: "", redFlags: [], convenience: 4, inclusions: 4 },
    { index: 2, snowScore: 9, confidence: "high", reasoning: "", valueNotes: "", redFlags: [], convenience: 5, inclusions: 5 },
    { index: 3, snowScore: 8, confidence: "high", reasoning: "", valueNotes: "", redFlags: [], convenience: 3, inclusions: 3 },
  ],
};

/** The results list, built the way the side panel builds it. */
const resultsList = (weights: Weights) => rankOrder(report.listings.map((l, index) => ({
  name: l.name, index, ratings: ratingsFor(report, index), price: l.price,
  snowScore: report.verdicts.find((v) => v.index === index)?.snowScore ?? null,
})), weights);

const deals = dealsFromReport(report, URL_);
const listingPins = report.listings.map((_, i) => pinFromListing(report, i, URL_, DEFAULT_WEIGHTS) as PinnedDeal);

describe("one ranking everywhere", () => {
  it("gives Top 5, pinned deals and the results list the same scores and the same order", () => {
    const main = resultsList(DEFAULT_WEIGHTS);
    const top = topDeals(deals, DEFAULT_WEIGHTS);
    const pinned = rankOrder([...listingPins].reverse(), DEFAULT_WEIGHTS); // pin order must not matter
    const topPins = rankOrder(top.map((d) => pinFromDeal(d, DEFAULT_WEIGHTS)), DEFAULT_WEIGHTS);

    const names = main.map((r) => r.name);
    expect(top.map((d) => d.name)).toEqual(names);
    expect(pinned.map((p) => p.name)).toEqual(names);
    expect(topPins.map((p) => p.name)).toEqual(names);

    for (const row of main) {
      const score = overallScore(row, DEFAULT_WEIGHTS);
      expect(overallScore(deals.find((d) => d.name === row.name)!, DEFAULT_WEIGHTS)).toBe(score);
      expect(pinnedScore(pinned.find((p) => p.name === row.name)!, DEFAULT_WEIGHTS)).toBe(score);
      expect(pinnedScore(topPins.find((p) => p.name === row.name)!, DEFAULT_WEIGHTS)).toBe(score);
    }
  });

  it("scores a perfect-snow listing by its weighted overall, not its snow rating", () => {
    const aiguille = deals.find((d) => d.name === "Aiguille")!;
    expect(aiguille.ratings["snow"]).toBe(5);
    const score = overallScore(aiguille, DEFAULT_WEIGHTS);
    expect(score).not.toBe(5);
    expect(score).toBe(overallScore({ ratings: ratingsFor(report, 0) }, DEFAULT_WEIGHTS));
  });

  it("follows changed priorities in every view, including deals pinned under the old ones", () => {
    const valueFirst: Weights = { ...DEFAULT_WEIGHTS, snow: 0, value: 3, altitude: 0 };
    const names = resultsList(valueFirst).map((r) => r.name);
    expect(names[0]).toBe("Budget");
    expect(topDeals(deals, valueFirst).map((d) => d.name)).toEqual(names);
    expect(rankOrder(listingPins, valueFirst).map((p) => p.name)).toEqual(names);
    const aiguille = listingPins[0]!;
    expect(pinnedScore(aiguille, valueFirst)).toBe(overallScore({ ratings: ratingsFor(report, 0) }, valueFirst));
    expect(pinnedScore(aiguille, valueFirst)).not.toBe(aiguille.overall); // the snapshot is not what is shown
  });

  it("breaks ties on the snow score, then the cheaper price, then keeps the original order", () => {
    const base = { ratings: { snow: 4 }, snowScore: 8, price: 500 };
    expect(compareRank({ ...base, snowScore: 9 }, base, DEFAULT_WEIGHTS)).toBeLessThan(0);
    expect(compareRank({ ...base, price: 400 }, base, DEFAULT_WEIGHTS)).toBeLessThan(0);
    expect(compareRank(base, { ...base, price: null }, DEFAULT_WEIGHTS)).toBeLessThan(0);
    expect(compareRank(base, { ...base }, DEFAULT_WEIGHTS)).toBe(0);
    expect(compareRank({ ratings: {}, snowScore: null, price: 1 }, base, DEFAULT_WEIGHTS)).toBeGreaterThan(0); // unscored sinks
    const tied = [{ ...base, id: "x" }, { ...base, id: "y" }];
    expect(rankOrder(tied, DEFAULT_WEIGHTS).map((t) => t.id)).toEqual(["x", "y"]);
  });

  it("writes the score with one decimal everywhere: panel, compare, map, summary and CSV", () => {
    const pin: PinnedDeal = { ...listingPins[0]!, ratings: { snow: 4 } }; // overall exactly 4
    const tr = englishTranslator();
    expect(new LocaleFormat(tr).rating(4)).toBe("4.0");
    expect(scoreText(4)).toBe("4.0");
    expect(overallLabel(pin, DEFAULT_WEIGHTS)).toBe("4.0/5");
    expect(summaryText([pin], DEFAULT_WEIGHTS, tr, (iso) => iso)).toContain("4.0/5");
    expect(pinsCsv([pin], DEFAULT_WEIGHTS, tr).split("\r\n")[1]).toContain(",4.0,");
    const cmp = buildComparison([pin, listingPins[2]!], { find: () => undefined }, DEFAULT_WEIGHTS);
    expect(cmp.find((r) => r.id === "overall")?.cells[0]).toEqual({ text: "4.0/5", stars: 4, score: true });
    const mapDeal = { ...deals[0]!, ratings: { snow: 4 } };
    expect(pinsFromDeals([mapDeal], DEFAULT_WEIGHTS)[0]?.detail).toBe("£457 · 4.0/5");
  });
});
