import { describe, expect, it } from "vitest";
import { CuratedFirstLocator, OpenMeteoGeocoder, rankCandidates, type ResortLocator } from "../src/climate/locator";
import { OpenMeteoClient } from "../src/climate/openMeteo";
import { bundledResortFacts } from "../src/resorts/bundled";
import { pinsFromReport } from "../src/map/pins";
import type { Fetcher } from "../src/util";
import type { AnalysisReport } from "../src/types";

const wrongLaPlagne = { name: "La Plagne", latitude: 45.6, longitude: -0.9, elevation: 610, country_code: "FR", admin1: "Nouvelle-Aquitaine", admin2: "Charente-Maritime" };
const rightLaPlagne = { name: "La Plagne", latitude: 45.508, longitude: 6.678, elevation: 1970, country_code: "FR", admin1: "Auvergne-Rhône-Alpes", admin2: "Savoie" };
const wrongCountry = { name: "La Plagne", latitude: 12, longitude: 12, elevation: 2000, country_code: "ES", admin1: "Aragon" };

/** A geocoder double: returns the given rows whatever the query, and records the requests. */
const geoFetcher = (rows: unknown[], urls: string[] = []): Fetcher => async (url) => {
  urls.push(url);
  return new Response(JSON.stringify(url.includes("geocoding") ? { results: rows } : { daily: { time: [], snowfall_sum: [], temperature_2m_mean: [] } }));
};

describe("curated resort facts first", () => {
  // Every pin that looked wrong in the Sunweb and Igluski reports must now come from checked coordinates.
  it.each([
    ["La Plagne, La Plagne Tarentaise, France", 45.5, 6.7],
    ["Vars, Les Orres, France", 44.57, 6.7],
    ["Samoëns, Le Grand Massif, France", 46.08, 6.73],
    ["Châtel, Portes du Soleil, France", 46.27, 6.84],
    ["Passo Tonale, Italy", 46.26, 10.58],
    ["Mayrhofen, Zillertal, Austria", 47.17, 11.87],
    ["Les Deux Alpes, France", 45.0, 6.12],
  ])("%s is located from the dataset, never the geocoder", async (query, lat, lon) => {
    const urls: string[] = [];
    const locator = new CuratedFirstLocator(bundledResortFacts(), new OpenMeteoGeocoder(geoFetcher([wrongLaPlagne], urls)));
    const place = await locator.locate(query);
    expect(place).toMatchObject({ confidence: "verified", source: "curated" });
    expect(place?.latitude).toBeCloseTo(lat, 0);
    expect(place?.longitude).toBeCloseTo(lon, 0);
    expect(urls).toEqual([]);
  });
});

describe("geocoder fallback", () => {
  const locate = (rows: unknown[], query: string, urls: string[] = []) => new OpenMeteoGeocoder(geoFetcher(rows, urls)).locate(query);

  it("asks for several results and passes only the resort name", async () => {
    const urls: string[] = [];
    await locate([rightLaPlagne], "Somewhere 1850, Some Area, France", urls);
    expect(urls[0]).toContain("count=10");
    expect(urls[0]).toContain("name=Somewhere");
    expect(urls[0]).not.toContain("1850");
  });

  it("skips a lowland namesake returned first and picks the Alpine one", async () => {
    const place = await locate([wrongLaPlagne, rightLaPlagne], "La Plagne, La Plagne Tarentaise, France");
    expect(place).toMatchObject({ latitude: 45.508, elevationM: 1970, confidence: "likely", source: "geocoded" });
  });

  it("rejects candidates from another country when the listing names one", async () => {
    expect(await locate([wrongCountry], "La Plagne, France")).toBeNull();
    const place = await locate([wrongCountry, rightLaPlagne], "La Plagne, France");
    expect(place?.latitude).toBe(45.508);
  });

  it("flags a lone lowland match as unverified instead of trusting it", async () => {
    const place = await locate([wrongLaPlagne], "La Plagne, France");
    expect(place?.confidence).toBe("unverified");
  });

  it("uses other place names in the listing to break ties between mountain namesakes", () => {
    const a = { name: "Les Sybelles", latitude: 1, longitude: 1, elevation: 1500, countryCode: "FR", areas: ["rhone alpes", "savoie"] };
    const b = { name: "Les Sybelles", latitude: 2, longitude: 2, elevation: 1500, countryCode: "FR", areas: ["occitanie", "ariege"] };
    const ranked = rankCandidates([b, a], "Les Sybelles, Savoie, France");
    expect(ranked[0]?.candidate).toBe(a);
  });
});

describe("OpenMeteoClient with locations", () => {
  const archive = JSON.stringify({ daily: { time: ["2025-03-01"], snowfall_sum: [10], temperature_2m_mean: [-3] } });
  const fetcherFor = (urls: string[]): Fetcher => async (url) => {
    urls.push(url);
    return new Response(archive);
  };

  it("uses the curated coordinates and village altitude for weather", async () => {
    const urls: string[] = [];
    const climate = await new OpenMeteoClient(fetcherFor(urls), () => new Date("2026-12-11T00:00:00Z")).lookup("La Plagne, La Plagne Tarentaise, France", 3);
    expect(climate).toMatchObject({ resort: "La Plagne", locationConfidence: "verified", elevationM: 1970 });
    expect(climate?.latitude).toBeCloseTo(45.5, 0);
    expect(urls.every((u) => !u.includes("geocoding"))).toBe(true);
    expect(urls[0]).toContain("elevation=1970");
  });

  it("pins an unverified place but fetches no weather and reports no altitude", async () => {
    const urls: string[] = [];
    const locator: ResortLocator = { locate: () => Promise.resolve({ name: "Ghost", latitude: 45, longitude: -1, elevationM: 610, confidence: "unverified", source: "geocoded" }) };
    const climate = await new OpenMeteoClient(fetcherFor(urls), undefined, 5, locator).lookup("Ghost, France", 3);
    expect(climate).toMatchObject({ locationConfidence: "unverified", elevationM: null, years: [] });
    expect(urls).toEqual([]);
  });
});

describe("map pins for unverified places", () => {
  it("marks them so the map can show them as uncertain", () => {
    const report: AnalysisReport = {
      summary: "", month: 3, notes: [], verdicts: [],
      listings: [{ name: "X", location: "Ghost, France", dates: null, board: null, priceText: null, price: null, currency: null, extras: {} }],
      climate: [{ resort: "Ghost, France", latitude: 45, longitude: -1, elevationM: null, month: 3, years: [], locationConfidence: "unverified" }],
    };
    expect(pinsFromReport(report, [0])[0]?.uncertain).toBe(true);
  });
});
