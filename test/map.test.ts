import { describe, expect, it } from "vitest";
import { DEFAULT_WEIGHTS } from "../src/compare/ratings";
import { dealsFromReport } from "../src/deals/deals";
import { resolveTileUrl } from "../src/map/mapView";
import { ExtensionOutlines } from "../src/map/outlines";
import { cardId, dealId, dealKey, pinsFromDeals, pinsFromReport } from "../src/map/pins";
import type { AnalysisReport, Listing } from "../src/types";

const listing = (name: string, location: string, price: number): Listing => ({
  name, location, dates: "Sat 13 Mar", board: null, priceText: `£${price}`, price, currency: "GBP", extras: {},
});
const report: AnalysisReport = {
  summary: "", month: 3, notes: [],
  climate: [
    { resort: "Valfréjus, France", latitude: 45.2, longitude: 6.6, elevationM: 1550, month: 3, years: [] },
    { resort: "Nowhere, X", latitude: 123, longitude: 6.6, elevationM: null, month: 3, years: [] },
  ],
  listings: [listing("A", "Valfréjus, France", 400), listing("B", "Valfréjus, France", 500), listing("C", "Nowhere, X", 600), listing("D", "Unknown, Y", 700)],
  verdicts: [0, 1, 2, 3].map((index) => ({ index, snowScore: 6, confidence: "low" as const, reasoning: "", valueNotes: "", redFlags: [] })),
};

describe("map pins", () => {
  it("makes one pin per resort with valid coordinates, pointing at its best-placed card", () => {
    const pins = pinsFromReport(report, [1, 0, 2, 3]); // B is the best card
    expect(pins).toHaveLength(1);
    expect(pins[0]).toMatchObject({ kind: "page", label: "Valfréjus", targetId: cardId(1), latitude: 45.2 });
    expect(pins[0]?.detail).toContain("2 listings");
    expect(pins[0]?.detail).toContain("1550");
  });

  it("carries coordinates onto session deals and makes deal pins that point at their list item", () => {
    const deals = dealsFromReport(report, "https://www.sunweb.co.uk/ski/search");
    expect(deals.find((d) => d.name === "A")?.latitude).toBe(45.2);
    expect(deals.find((d) => d.name === "D")?.latitude).toBeUndefined();
    const pins = pinsFromDeals(deals, DEFAULT_WEIGHTS);
    expect(pins.map((p) => p.label).sort()).toEqual(["A", "B"]); // C has invalid coords, D none
    const a = deals.find((d) => d.name === "A");
    expect(pins.find((p) => p.label === "A")?.targetId).toBe(dealId(dealKey(a!)));
  });
});

describe("tile URL", () => {
  it("is opt-in: only https templates with {z}/{x}/{y}; blank means offline outlines", () => {
    expect(resolveTileUrl("")).toBeNull();
    expect(resolveTileUrl("http://t.test/{z}/{x}/{y}.png")).toBeNull();
    expect(resolveTileUrl("javascript:alert(1)//{z}/{x}/{y}")).toBeNull();
    expect(resolveTileUrl("https://t.test/{z}/{x}")).toBeNull();
    expect(resolveTileUrl("https://t.test/{z}/{x}/{y}.png?key=1")).toBe("https://t.test/{z}/{x}/{y}.png?key=1");
  });
});

describe("ExtensionOutlines", () => {
  it("converts bundled TopoJSON countries into GeoJSON features", async () => {
    const topology = {
      type: "Topology", arcs: [[[0, 0], [10, 0], [0, 10], [-10, 0], [0, -10]]], transform: { scale: [1, 1], translate: [5, 45] },
      objects: { countries: { type: "GeometryCollection", geometries: [{ type: "Polygon", arcs: [[0]], properties: { name: "Testland" } }] } },
    };
    const outlines = new ExtensionOutlines("x://countries", async () => new Response(JSON.stringify(topology)));
    const data = await outlines.load();
    expect(data.features).toHaveLength(1);
    expect(data.features[0]?.properties?.["name"]).toBe("Testland");
    await expect(new ExtensionOutlines("x://c", async () => new Response("", { status: 404 })).load()).rejects.toThrow(/unavailable/);
  });
});
