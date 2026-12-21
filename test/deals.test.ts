import { describe, expect, it } from "vitest";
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
  it("scores snow x price relative to the page median and ignores unscored listings", () => {
    const deals = dealsFromReport(report([["Cheap", 400, 8], ["Mid", 600, 8], ["Dear", 1200, 8]]), "https://www.sunweb.co.uk/ski/search?x=1");
    const by = Object.fromEntries(deals.map((d) => [d.name, d.dealScore]));
    expect(by["Cheap"]).toBe(12); // 8 x 1.5 (clamped)
    expect(by["Mid"]).toBe(8);
    expect(by["Dear"]).toBe(4); // 8 x 0.5 (clamped)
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
    const top = topDeals(all);
    expect(top).toHaveLength(5);
    expect(new Set(top.map((d) => d.site))).toEqual(new Set(["a.test", "b.test"]));
    expect(top[0]?.dealScore).toBeGreaterThanOrEqual(top[4]?.dealScore ?? 0);
    expect(top.some((d) => d.name === "F")).toBe(false);
  });

  it("clears the session list", async () => {
    const store = new DealsStore(new MemoryArea());
    await store.record(dealsFromReport(report([["A", 1, 5]]), "https://a.test/"));
    await store.clear();
    expect(await store.all()).toEqual([]);
  });
});
