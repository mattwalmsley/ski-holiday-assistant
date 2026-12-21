import { describe, expect, it } from "vitest";
import { DEFAULT_WEIGHTS, ratingsFor } from "../src/compare/ratings";
import { DealsStore, dealsFromReport, topDeals } from "../src/deals/deals";
import type { StorageAreaLike } from "../src/settings/repository";
import type { AnalysisReport, Listing } from "../src/types";

class MemoryArea implements StorageAreaLike {
  readonly data = new Map<string, unknown>();
  async get(key: string) { return this.data.has(key) ? { [key]: this.data.get(key) } : {}; }
  async set(items: Record<string, unknown>) { for (const [k, v] of Object.entries(items)) this.data.set(k, v); }
  async remove(key: string) { this.data.delete(key); }
}

const listing = (name: string, price: number): Listing => ({
  name, location: "Valfréjus, France", dates: "Sat 13 Mar", board: null, priceText: `£${price}`, price, currency: "GBP", extras: {},
});
const report = (items: Array<[string, number, number]>): AnalysisReport => ({
  summary: "", climate: [], month: 3, notes: [],
  listings: items.map(([n, p]) => listing(n, p)),
  verdicts: items.map(([, , snow], index) => ({ index, snowScore: snow, confidence: "medium", reasoning: "", valueNotes: "", redFlags: [] })),
});

describe("deals", () => {
  it("carries the results card's own ratings (value against the page median) and ignores unscored listings", () => {
    const r = report([["Cheap", 400, 8], ["Mid", 600, 8], ["Dear", 1200, 8]]);
    const deals = dealsFromReport(r, "https://www.sunweb.co.uk/ski/search?x=1");
    deals.forEach((d, i) => expect(d.ratings).toEqual(ratingsFor(r, i)));
    const by = Object.fromEntries(deals.map((d) => [d.name, d.ratings["value"]]));
    expect(by["Cheap"]).toBe(5);
    expect(by["Mid"]).toBe(3);
    expect(by["Dear"]).toBe(1);
    expect(deals[0]?.site).toBe("www.sunweb.co.uk");
    expect(dealsFromReport(report([["A", 1, 5]]), "not a url")).toEqual([]);
  });

  it("keeps the best 5 across sites and replaces re-analysed listings instead of duplicating", async () => {
    const store = new DealsStore(new MemoryArea());
    await store.record(dealsFromReport(report([["A", 400, 9], ["B", 500, 7], ["C", 600, 6]]), "https://a.test/ski"));
    await store.record(dealsFromReport(report([["D", 300, 8], ["E", 900, 9], ["F", 700, 3]]), "https://b.test/ski"));
    await store.record(dealsFromReport(report([["A", 400, 9], ["B", 500, 7], ["C", 600, 6]]), "https://a.test/ski"));
    const all = await store.all();
    expect(all).toHaveLength(6);
    const top = topDeals(all, DEFAULT_WEIGHTS);
    expect(top).toHaveLength(5);
    expect(new Set(top.map((d) => d.site))).toEqual(new Set(["a.test", "b.test"]));
    expect(top.some((d) => d.name === "F")).toBe(false);
  });

  it("reads deals saved by an older version (no ratings) using their snow rating", async () => {
    const area = new MemoryArea();
    area.data.set("sessionDeals", [{ site: "a.test", pageUrl: "https://a.test/", name: "Old", location: null, dates: null, priceText: null, price: null, currency: null, snowScore: 8, dealScore: 9, seenAt: "x" }]);
    expect((await new DealsStore(area).all())[0]?.ratings).toEqual({ snow: 4 });
  });

  it("clears the session list", async () => {
    const store = new DealsStore(new MemoryArea());
    await store.record(dealsFromReport(report([["A", 1, 5]]), "https://a.test/"));
    await store.clear();
    expect(await store.all()).toEqual([]);
  });
});
