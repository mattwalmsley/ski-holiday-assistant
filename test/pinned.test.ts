import { describe, expect, it } from "vitest";
import { DEFAULT_WEIGHTS } from "../src/compare/ratings";
import type { Deal } from "../src/deals/deals";
import { LocaleFormat } from "../src/i18n/format";
import { englishTranslator } from "../src/i18n/english";
import { pinsFromPinned } from "../src/map/pins";
import { MAX_PINNED, PinnedStore, pinFromDeal, pinFromListing, type PinnedDeal } from "../src/pinned/pinned";
import type { AnalysisReport } from "../src/types";

class MemoryArea {
  data = new Map<string, unknown>();
  get(key: string): Promise<Record<string, unknown>> { return Promise.resolve(this.data.has(key) ? { [key]: this.data.get(key) } : {}); }
  set(items: Record<string, unknown>): Promise<void> { for (const [k, v] of Object.entries(items)) this.data.set(k, structuredClone(v)); return Promise.resolve(); }
  remove(key: string): Promise<void> { this.data.delete(key); return Promise.resolve(); }
}

const report: AnalysisReport = {
  summary: "", month: 3, notes: [],
  climate: [{ resort: "La Plagne, France", latitude: 45.5, longitude: 6.7, elevationM: 1970, month: 3, years: [], locationConfidence: "verified" }],
  listings: [{ name: "Chalet A", location: "La Plagne, France", dates: "Sat 13 Mar", board: null, priceText: "£899", price: 899, currency: "GBP", extras: {}, imageUrl: "https://img.example/a.jpg" }],
  verdicts: [{ index: 0, snowScore: 9, confidence: "high", reasoning: "SECRET REASONING", valueNotes: "", redFlags: [] }],
};
const NOW = new Date("2026-12-11T16:00:00Z");
const pin = (n: number): PinnedDeal => ({ ...(pinFromListing(report, 0, "https://www.sunweb.co.uk/ski?x=1", DEFAULT_WEIGHTS, NOW) as PinnedDeal), id: `id-${n}`, name: `Deal ${n}` });

describe("pinned snapshot", () => {
  it("keeps what is needed to view the deal later, and nothing the AI wrote", () => {
    const snap = pinFromListing(report, 0, "https://www.sunweb.co.uk/ski?x=1", DEFAULT_WEIGHTS, NOW) as PinnedDeal;
    expect(snap).toMatchObject({
      site: "www.sunweb.co.uk", pageUrl: "https://www.sunweb.co.uk/ski?x=1", name: "Chalet A", location: "La Plagne, France",
      dates: "Sat 13 Mar", priceText: "£899", price: 899, currency: "GBP", snowScore: 9,
      imageUrl: "https://img.example/a.jpg", latitude: 45.5, longitude: 6.7, pinnedAt: "2026-12-11T16:00:00.000Z",
    });
    expect(snap.ratings["snow"]).toBe(5);
    expect(snap.overall).not.toBeNull();
    expect(JSON.stringify(snap)).not.toContain("SECRET REASONING");
  });

  it("gives the same listing the same id, and rejects a bad page url or index", () => {
    const a = pinFromListing(report, 0, "https://a.example/x", DEFAULT_WEIGHTS) as PinnedDeal;
    const b = pinFromListing(report, 0, "https://a.example/y", DEFAULT_WEIGHTS) as PinnedDeal;
    expect(a.id).toBe(b.id);
    expect(pinFromListing(report, 5, "https://a.example/", DEFAULT_WEIGHTS)).toBeNull();
    expect(pinFromListing(report, 0, "not a url", DEFAULT_WEIGHTS)).toBeNull();
  });

  it("can be made from a Top 5 entry", () => {
    const deal: Deal = { site: "s.example", pageUrl: "https://s.example/p", name: "N", location: "Vars, France", dates: null, priceText: "€1", price: 1, currency: "EUR", snowScore: 7, ratings: { snow: 4, value: 2 }, seenAt: "x", latitude: 44.5, longitude: 6.7 };
    expect(pinFromDeal(deal, DEFAULT_WEIGHTS, NOW)).toMatchObject({ name: "N", snowScore: 7, ratings: { snow: 4, value: 2 }, overall: 3.2, latitude: 44.5, pinnedAt: NOW.toISOString() });
  });
});

describe("PinnedStore", () => {
  it("persists across store instances (a browser restart) and lists newest first", async () => {
    const area = new MemoryArea();
    await new PinnedStore(area).add(pin(1));
    await new PinnedStore(area).add(pin(2));
    const reopened = await new PinnedStore(area).all();
    expect(reopened.map((p) => p.id)).toEqual(["id-2", "id-1"]);
    expect(reopened[0]?.imageUrl).toBe("https://img.example/a.jpg");
  });

  it("stops at the cap without evicting anything, and says so", async () => {
    const store = new PinnedStore(new MemoryArea());
    for (let i = 1; i <= MAX_PINNED; i++) expect(await store.add(pin(i))).toBe("added");
    expect(await store.add(pin(99))).toBe("full");
    const ids = (await store.all()).map((p) => p.id);
    expect(ids).toHaveLength(MAX_PINNED);
    expect(ids).not.toContain("id-99");
    expect(ids).toContain("id-1");
    await store.remove("id-1");
    expect(await store.add(pin(99))).toBe("added");
  });

  it("does not pin the same deal twice", async () => {
    const store = new PinnedStore(new MemoryArea());
    expect(await store.add(pin(1))).toBe("added");
    expect(await store.add(pin(1))).toBe("exists");
    expect(await store.all()).toHaveLength(1);
    expect(await store.has("id-1")).toBe(true);
  });

  it("removes one, clears all, and ignores damaged records", async () => {
    const area = new MemoryArea();
    const store = new PinnedStore(area);
    await store.add(pin(1));
    await store.add(pin(2));
    await store.remove("id-1");
    expect((await store.all()).map((p) => p.id)).toEqual(["id-2"]);
    area.data.set("pinnedDeals", [{ id: "x" }, "junk", ...(area.data.get("pinnedDeals") as unknown[])]);
    expect((await store.all()).map((p) => p.id)).toEqual(["id-2"]);
    await store.clear();
    expect(await store.all()).toEqual([]);
  });

  it("is kept in local storage under its own key, apart from the session Top 5", async () => {
    const area = new MemoryArea();
    await new PinnedStore(area).add(pin(1));
    expect([...area.data.keys()]).toEqual(["pinnedDeals"]);
  });
});

describe("pinned on the map and in dates", () => {
  it("pinned deals get their own pin kind, skipping ones without coordinates", () => {
    const withoutPlace: PinnedDeal = { ...pin(2), latitude: undefined, longitude: undefined } as unknown as PinnedDeal;
    const pins = pinsFromPinned([pin(1), withoutPlace]);
    expect(pins).toHaveLength(1);
    expect(pins[0]).toMatchObject({ kind: "pinned", targetId: "pinned-id-1" });
  });

  it("formats the saved date for the locale", () => {
    expect(new LocaleFormat(englishTranslator()).date("2026-12-11T16:00:00Z")).toMatch(/11 Dec 2026/);
    expect(new LocaleFormat(englishTranslator()).date("nonsense")).toBe("");
  });
});
