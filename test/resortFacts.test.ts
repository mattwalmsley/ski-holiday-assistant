import { describe, expect, it } from "vitest";
import { bundledResortFacts } from "../src/resorts/bundled";
import { CuratedResortFactsProvider, normaliseLocation, parseResortDataset } from "../src/resorts/curatedProvider";
import dataset from "../src/resorts/resorts.json";

const facts = bundledResortFacts();
const idOf = (location: string): string | undefined => facts.find(location)?.id;

describe("normaliseLocation", () => {
  it("folds accents, case, punctuation and saint abbreviations", () => {
    expect(normaliseLocation("St. Jean d'Arves")).toBe("saint jean d arves");
    expect(normaliseLocation("  VALFRÉJUS ")).toBe("valfrejus");
    expect(normaliseLocation("Arc1800")).toBe("arc 1800");
    expect(normaliseLocation("Sankt Anton")).toBe("saint anton");
  });
});

describe("bundled resort facts – Sunweb location strings", () => {
  // Exactly as they appear on sunweb.co.uk listing cards (Matt's screenshots / debug report).
  it.each([
    ["Valfréjus, Valfréjus, France", "valfrejus"],
    ["Le Corbier, Les Sybelles, France", "le-corbier"],
    ["Val Cenis, Val Cenis , France", "val-cenis"],
    ["St. Jean d'Arves, Les Sybelles, France", "saint-jean-d-arves"],
    ["St. François Longchamp, Le Grand Domaine, France", "saint-francois-longchamp"],
  ])("%s -> %s", (location, id) => {
    expect(idOf(location)).toBe(id);
  });

  it("returns the ski-area range and verified coordinates for Valfréjus", () => {
    const valfrejus = facts.find("Valfréjus, Valfréjus, France");
    expect(valfrejus).toMatchObject({
      name: "Valfréjus",
      country: "FR",
      skiArea: null,
      villageAltitudeM: 1550,
      baseAltitudeM: 1550,
      topAltitudeM: 2737,
      verticalDropM: 1187,
      glacier: false,
    });
    expect(valfrejus?.latitude).toBeCloseTo(45.171, 2);
    expect(valfrejus?.source).toContain("skiresort.info");
  });

  it("gives Le Corbier the Les Sybelles linked-area range", () => {
    expect(facts.find("Le Corbier, Les Sybelles, France")).toMatchObject({
      skiArea: "Les Sybelles",
      baseAltitudeM: 1100,
      topAltitudeM: 2620,
    });
  });
});

describe("bundled resort facts – tolerant matching", () => {
  it.each([
    ["VAL D'ISERE", "val-d-isere"],
    ["val d isere, france", "val-d-isere"],
    ["Les Arcs 1950, Paradiski, France", "les-arcs-1950"],
    ["Arc1800", "les-arcs-1800"],
    ["La Rosière 1850, Espace San Bernardo, France", "la-rosiere"],
    ["Tignes - Val Claret, France", "tignes"],
    ["Courchevel 1650", "courchevel-moriond"],
    ["Sölden, Ötztal, Austria", "solden"],
    ["Soelden", "solden"],
    ["St Anton am Arlberg, Tirol, Österreich", "st-anton"],
    ["Hotel Alpina in Zermatt", "zermatt"],
    ["Breuil-Cervinia, Aosta Valley, Italy", "breuil-cervinia"],
    ["Bansko, Bulgaria", "bansko"],
  ])("%s -> %s", (location, id) => {
    expect(idOf(location)).toBe(id);
  });

  it("returns undefined for unknown places and bare ski-area names", () => {
    expect(facts.find("Unknown, X")).toBeUndefined();
    expect(facts.find("Les Sybelles, France")).toBeUndefined();
    expect(facts.find("")).toBeUndefined();
  });

  it("does not substring-match generic names", () => {
    expect(facts.find("Going out in the city")).toBeUndefined();
  });
});

describe("country disambiguation", () => {
  const area = { name: null, baseAltitudeM: 1000, topAltitudeM: 2000, glacier: false, source: "test" };
  const resort = (id: string, country: string) => ({
    id, name: "Samename", aliases: [], country, area: "a", latitude: 46, longitude: 8,
    villageAltitudeM: 1200, snowmakingPercent: null, source: "test",
  });
  const provider = CuratedResortFactsProvider.fromDataset({ areas: { a: area }, resorts: [resort("x-fr", "FR"), resort("x-at", "AT")] });

  it("prefers the resort in the named country", () => {
    expect(provider.find("Samename, Austria")?.id).toBe("x-at");
    expect(provider.find("Samename, France")?.id).toBe("x-fr");
    expect(provider.find("Samename, Italy")).toBeUndefined();
    expect(provider.find("Samename")?.id).toBe("x-fr");
  });
});

describe("dataset validation", () => {
  it("rejects malformed datasets", () => {
    expect(() => parseResortDataset({})).toThrow(/areas/);
    expect(() => parseResortDataset({ areas: {}, resorts: [{ id: "a" }] })).toThrow(/name/);
    expect(() =>
      parseResortDataset({
        areas: {},
        resorts: [{ id: "a", name: "A", aliases: [], area: "missing", country: "FR", latitude: 1, longitude: 1, villageAltitudeM: null, snowmakingPercent: null, source: "s" }],
      }),
    ).toThrow(/unknown area/);
  });

  const all = parseResortDataset(dataset as unknown).map((entry) => entry.facts);

  it("covers at least 150 resorts", () => {
    expect(all.length).toBeGreaterThanOrEqual(150);
  });

  // Rough bounding boxes – catches swapped lat/lon or a resort filed under the wrong country.
  const boxes: Readonly<Record<string, readonly [number, number, number, number]>> = {
    FR: [42.3, 46.5, -0.5, 7.7],
    AT: [46.3, 48.0, 9.5, 14.5],
    CH: [45.8, 47.1, 6.0, 10.5],
    IT: [44.0, 47.0, 6.6, 12.5],
    AD: [42.4, 42.7, 1.4, 1.8],
    BG: [41.3, 42.5, 22.5, 25.0],
    ES: [36.9, 43.0, -4.0, 1.5],
  };

  it.each(all.map((resort) => [resort.id, resort] as const))("%s has plausible facts", (_id, resort) => {
    const box = boxes[resort.country];
    expect(box, `no box for ${resort.country}`).toBeDefined();
    if (!box) return;
    expect(resort.latitude).toBeGreaterThanOrEqual(box[0]);
    expect(resort.latitude).toBeLessThanOrEqual(box[1]);
    expect(resort.longitude).toBeGreaterThanOrEqual(box[2]);
    expect(resort.longitude).toBeLessThanOrEqual(box[3]);
    if (resort.baseAltitudeM !== null && resort.topAltitudeM !== null) {
      expect(resort.topAltitudeM).toBeGreaterThan(resort.baseAltitudeM);
      expect(resort.topAltitudeM).toBeLessThan(4000);
    }
    if (resort.villageAltitudeM !== null && resort.topAltitudeM !== null) {
      expect(resort.villageAltitudeM).toBeLessThan(resort.topAltitudeM);
      expect(resort.villageAltitudeM).toBeGreaterThan(400);
    }
    expect(resort.source.length).toBeGreaterThan(10);
  });

  it("flags the glacier areas", () => {
    for (const location of ["Tignes", "Hintertux", "Zermatt", "Les 2 Alpes", "Sölden", "Saas-Fee"]) {
      expect(facts.find(location)?.glacier, location).toBe(true);
    }
    expect(facts.find("Valfréjus")?.glacier).toBe(false);
  });

  it("has no alias claimed by two resorts in the same country", () => {
    const owners = new Map<string, string>();
    for (const entry of parseResortDataset(dataset as unknown)) {
      for (const key of entry.keys) {
        const scoped = `${entry.facts.country}:${key}`;
        expect(owners.get(scoped), `${key} on ${entry.facts.id} and ${owners.get(scoped) ?? ""}`).toBeUndefined();
        owners.set(scoped, entry.facts.id);
      }
    }
  });
});
