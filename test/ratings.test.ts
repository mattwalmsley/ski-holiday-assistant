import { describe, expect, it } from "vitest";
import { DEFAULT_WEIGHTS, altitudeStars, overallRating, ratingsFor } from "../src/compare/ratings";
import { PreferencesRepository } from "../src/settings/preferences";
import type { AnalysisReport, Listing } from "../src/types";

const listing = (name: string, price: number | null, location = "Valfréjus, France"): Listing => ({
  name, location, dates: null, board: null, priceText: null, price, currency: "GBP", extras: {},
});

const report: AnalysisReport = {
  summary: "", month: 3, notes: [],
  climate: [{ resort: "Valfréjus, France", latitude: 0, longitude: 0, elevationM: 1550, month: 3, years: [] }],
  listings: [listing("Cheap", 400), listing("Mid", 600), listing("Dear", 1200), listing("NoPrice", null)],
  verdicts: [
    { index: 0, snowScore: 9, confidence: "high", reasoning: "", valueNotes: "", redFlags: [], convenience: 5, inclusions: 4 },
    { index: 1, snowScore: 5, confidence: "low", reasoning: "", valueNotes: "", redFlags: [] },
  ],
};

describe("ratings", () => {
  it("maps each category to 1-5 stars and leaves out what has no data", () => {
    expect(ratingsFor(report, 0)).toEqual({ snow: 5, convenience: 5, inclusions: 4, value: 5, altitude: 3 });
    expect(ratingsFor(report, 1)).toEqual({ snow: 3, value: 3, altitude: 3 });
    expect(ratingsFor(report, 2).value).toBe(1);
    expect(ratingsFor(report, 3)).toEqual({ altitude: 3 });
    expect(ratingsFor(report, 99)).toEqual({});
  });

  it("bands altitude", () => {
    expect([800, 1000, 1300, 1600, 2000].map(altitudeStars)).toEqual([1, 2, 3, 4, 5]);
  });

  it("weights categories, ignoring Off ones and missing data", () => {
    const r = { snow: 5, value: 1, altitude: 3 };
    expect(overallRating(r, DEFAULT_WEIGHTS)).toBe(3.3); // (5*3 + 1*2 + 3*1) / 6
    expect(overallRating(r, { ...DEFAULT_WEIGHTS, value: 0 })).toBe(4.5); // (15 + 3) / 4
    expect(overallRating(r, { snow: 0, value: 0, altitude: 0, convenience: 0, inclusions: 0 })).toBeNull();
    expect(overallRating({}, DEFAULT_WEIGHTS)).toBeNull();
  });

  it("stores weights in preferences and repairs bad values", async () => {
    const data = new Map<string, unknown>([["preferences", { weights: { snow: 9, value: -2, altitude: "x" } }]]);
    const repo = new PreferencesRepository({
      get: async (k) => (data.has(k) ? { [k]: data.get(k) } : {}),
      set: async (items) => { for (const [k, v] of Object.entries(items)) data.set(k, v); },
      remove: async (k) => { data.delete(k); },
    });
    expect((await repo.load()).weights).toEqual({ ...DEFAULT_WEIGHTS, snow: 3, value: 0 });
  });
});
