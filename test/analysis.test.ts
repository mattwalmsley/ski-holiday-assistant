import { describe, expect, it } from "vitest";
import { HolidayAnalyser } from "../src/analysis/analyser";
import { OpenMeteoGeocoder } from "../src/climate/locator";
import { OpenMeteoClient, type ClimateHint, type ResortDataSource } from "../src/climate/openMeteo";
import type { LlmProvider } from "../src/llm/provider";
import { LlmAltitudeEstimator, type AltitudeEstimator } from "../src/score/elevation";
import type { ResortFacts, ResortFactsProvider } from "../src/shared/resortFacts";
import { AnalysisService, type PageGateway } from "../src/background/service";
import { NullDebugSink } from "../src/debug";
import { CardFinder } from "../src/dom/cardFinder";
import { PageSampler } from "../src/dom/pageSampler";
import { DomReducer } from "../src/dom/reducer";
import { SchemaCache } from "../src/schema/cache";
import { SchemaExtractor } from "../src/schema/extractor";
import { SchemaValidator } from "../src/schema/validator";
import type { ExtractionSchema, Listing, ResortClimate } from "../src/types";
import type { Fetcher } from "../src/util";
import { GOOD_SCHEMA, ScriptedLlm, loadFixture } from "./helpers";

describe("OpenMeteoClient", () => {
  /** One archive response per year, for March: two days, one hourly snow-depth reading per day. */
  const archive = (url: string): Response => {
    const year = /start_date=(\d{4})/.exec(url)?.[1] ?? "0";
    const deep = year === "2025" ? [0.5, 0.1] : [0.2, 0.4];
    return new Response(JSON.stringify({
      daily: {
        time: [`${year}-03-01`, `${year}-03-02`],
        snowfall_sum: year === "2025" ? [10, 5.5] : [20, 0],
        temperature_2m_mean: year === "2025" ? [-3, 1] : [-1, -1],
      },
      hourly: { time: [`${year}-03-01T06:00`, `${year}-03-02T06:00`], snow_depth: deep },
    }));
  };

  it("geocodes the first segment and fetches the travel month for each of the last years", async () => {
    const urls: string[] = [];
    const fetcher: Fetcher = async (url) => {
      urls.push(url);
      if (url.includes("geocoding-api")) {
        return new Response(JSON.stringify({ results: [{ name: "Valfréjus", latitude: 45.2, longitude: 6.6, elevation: 1550 }] }));
      }
      return archive(url);
    };
    const client = new OpenMeteoClient(fetcher, () => new Date("2026-12-11T00:00:00Z"), 2, new OpenMeteoGeocoder(fetcher));
    const climate = await client.lookup("Valfréjus, Valfréjus, France", 3);
    expect(urls[0]).toContain("name=Valfr%C3%A9jus");
    const archives = urls.filter((u) => u.includes("archive-api"));
    expect(archives).toHaveLength(2);
    expect(archives[0]).toContain("start_date=2024-03-01");
    expect(archives[0]).toContain("end_date=2024-03-31");
    expect(archives[1]).toContain("end_date=2025-03-31");
    expect(archives[0]).toContain("hourly=snow_depth");
    expect(archives[0]).toContain("elevation=1550");
    expect(climate?.elevationM).toBe(1550);
    expect(climate?.years).toEqual([
      { year: 2024, snowfallCm: 20, meanTempC: -1, daysBelowFreezing: 2, days: 2, daysWithSnowDepth: 1, meanFreezingLevelM: 1396 },
      { year: 2025, snowfallCm: 15.5, meanTempC: -1, daysBelowFreezing: 1, days: 2, daysWithSnowDepth: 1, meanFreezingLevelM: 1396 },
    ]);
  });

  it("uses known coordinates and the top-station elevation instead of geocoding", async () => {
    const urls: string[] = [];
    const fetcher: Fetcher = async (url) => { urls.push(url); return archive(url); };
    const client = new OpenMeteoClient(fetcher, () => new Date("2026-12-11T00:00:00Z"), 1, new OpenMeteoGeocoder(fetcher));
    const climate = await client.lookup("Val Thorens, France", 3, { latitude: 45.3, longitude: 6.58, elevationM: 3230 });
    expect(urls.some((u) => u.includes("geocoding-api"))).toBe(false);
    expect(urls[0]).toContain("elevation=3230");
    expect(climate?.elevationM).toBe(3230);
    // 3230 m + (-1 C / 0.0065 C per m) = 3076 m
    expect(climate?.years[0]?.meanFreezingLevelM).toBe(3076);
  });

  it("keeps the years that loaded when one year fails, and reports no snow depth when it is missing", async () => {
    const fetcher: Fetcher = async (url) => {
      if (url.includes("start_date=2024")) return new Response("down", { status: 500 });
      return new Response(JSON.stringify({ daily: { time: ["2025-03-01"], snowfall_sum: [1], temperature_2m_mean: [2] } }));
    };
    const climate = await new OpenMeteoClient(fetcher, () => new Date("2026-01-01T00:00:00Z"), 2, new OpenMeteoGeocoder(fetcher))
      .lookup("X", 3, { latitude: 1, longitude: 2 });
    expect(climate?.years).toEqual([
      { year: 2025, snowfallCm: 1, meanTempC: 2, daysBelowFreezing: 0, days: 1, daysWithSnowDepth: null, meanFreezingLevelM: null },
    ]);
  });

  it("returns null when the place is unknown", async () => {
    const fetcher: Fetcher = async () => new Response(JSON.stringify({}));
    expect(await new OpenMeteoClient(fetcher).lookup("Nowhere", 3)).toBeNull();
  });
});

const climateFor = (resort: string, month: number): ResortClimate => ({
  resort, latitude: 45, longitude: 6, elevationM: 1500, month,
  years: [{ year: 2025, snowfallCm: 40, meanTempC: -2, daysBelowFreezing: 20, days: 31, daysWithSnowDepth: 25, meanFreezingLevelM: 1190 }],
});

class FakeClimate implements ResortDataSource {
  readonly asked: string[] = [];
  async lookup(q: string, month: number) {
    this.asked.push(q);
    return q.includes("Unknown") ? null : climateFor(q, month);
  }
}

const VAL_THORENS: ResortFacts = {
  id: "val-thorens", name: "Val Thorens", country: "FR", skiArea: "Les 3 Vallées", latitude: 45.298, longitude: 6.58,
  villageAltitudeM: 2300, baseAltitudeM: 1800, topAltitudeM: 3230, verticalDropM: 1430, glacier: false,
  snowmakingPercent: 40, source: "test fixture",
};

const listing = (name: string, location: string | null, dates: string | null): Listing => ({
  name, location, dates, board: null, priceText: "£1", price: 1, currency: "GBP", extras: {},
});

describe("HolidayAnalyser", () => {
  const reply = JSON.stringify({
    summary: "Both are fine.",
    verdicts: [
      { index: 0, snowScore: 11, confidence: "medium", reasoning: "ok", valueNotes: "v", redFlags: ["low altitude", 5] },
      { index: 1, snowScore: 3, confidence: "bogus", reasoning: "meh", valueNotes: "", redFlags: [] },
      { index: 9, snowScore: 5, confidence: "high", reasoning: "out of range", valueNotes: "", redFlags: [] },
    ],
  });

  it("infers the month, dedupes resorts, clamps scores and ignores bad verdicts", async () => {
    const llm = new ScriptedLlm([reply]);
    const climate = new FakeClimate();
    const report = await new HolidayAnalyser(llm, climate).analyse(
      [listing("A", "Valfréjus, France", "Sat 13 Mar | 8 days"), listing("B", "Valfréjus, France", null), listing("C", "Unknown, X", null)],
      null,
    );
    expect(report.month).toBe(3);
    expect(climate.asked).toEqual(["Valfréjus, France", "Unknown, X"]);
    expect(report.climate).toHaveLength(1);
    expect(report.notes.some((n) => n.includes("Unknown, X"))).toBe(true);
    expect(report.verdicts.map((v) => v.index)).toEqual([0, 1]);
    // Resort has data, so the AI's absolute 11 is ignored: deterministic base, no adjustment given.
    expect(report.verdicts[0]).toMatchObject({ snowScore: 5.3, confidence: "medium", redFlags: ["low altitude"] });
    expect(report.verdicts[0]?.snow).toMatchObject({ method: "deterministic+llm", baseScore: 5.3, adjustment: 0, finalScore: 5.3 });
    expect(report.verdicts[1]?.confidence).toBe("low");
    expect(llm.requests[0]?.user).toContain('"snowfallCm":40');
    expect(llm.requests[0]?.system).toContain("untrusted");
  });

  it("lets the AI adjust the deterministic score only within the bounded range", async () => {
    const llm = new ScriptedLlm([JSON.stringify({
      summary: "s",
      verdicts: [
        { index: 0, snowAdjustment: 4, adjustmentReason: "north-facing glacier", snowScore: 2, confidence: "high", reasoning: "", valueNotes: "", redFlags: [] },
        { index: 1, snowAdjustment: -0.5, adjustmentReason: "sunny slopes", confidence: "high", reasoning: "", valueNotes: "", redFlags: [] },
      ],
    })]);
    const report = await new HolidayAnalyser(llm, new FakeClimate()).analyse(
      [listing("A", "Valfréjus, France", "1 Mar"), listing("B", "Valfréjus, France", "1 Mar")], 3,
    );
    expect(report.verdicts[0]?.snow).toMatchObject({ baseScore: 5.3, adjustment: 1.5, maxAdjustment: 1.5, finalScore: 6.8, adjustmentReason: "north-facing glacier" });
    expect(report.verdicts[0]?.snowScore).toBe(6.8);
    expect(report.verdicts[1]?.snowScore).toBe(4.8);
    expect(report.verdicts[0]?.snow?.breakdown?.components.map((c) => c.id)).toEqual(["altitude", "coldDays", "snowfall", "snowCover", "freezingLevel"]);
    expect(llm.requests[0]?.user).toContain('"baseSnowScore":5.3');
  });

  it("falls back to the AI's own score, flagged llm-only, when a resort has no weather data", async () => {
    const llm = new ScriptedLlm([JSON.stringify({
      summary: "s", verdicts: [{ index: 0, snowScore: 7, snowAdjustment: 1, confidence: "low", reasoning: "", valueNotes: "", redFlags: [] }],
    })]);
    const report = await new HolidayAnalyser(llm, new FakeClimate()).analyse([listing("A", "Unknown, X", "1 Mar")], 3);
    expect(report.verdicts[0]?.snow).toMatchObject({ method: "llm-only", baseScore: null, finalScore: 7, breakdown: null });
  });

  it("uses curated resort facts first and AI altitude estimates (flagged unverified) for the rest", async () => {
    const hints: Array<[string, ClimateHint | undefined]> = [];
    const climate: ResortDataSource = {
      lookup: async (q, month, hint) => {
        hints.push([q, hint]);
        return { ...climateFor(q, month), elevationM: hint?.elevationM ?? 1500 };
      },
    };
    const facts: ResortFactsProvider = {
      find: (text) => (text.startsWith("Val Thorens") ? VAL_THORENS : undefined),
    };
    const llm = new ScriptedLlm([
      JSON.stringify({ resorts: [{ location: "Obscureville, AT", topM: 2100, baseM: 1100 }, { location: "Injected", topM: 9000 }] }),
      JSON.stringify({ summary: "s", verdicts: [] }),
    ]);
    const report = await new HolidayAnalyser(llm, climate, undefined, undefined, undefined, { facts, altitudes: new LlmAltitudeEstimator(llm) }).analyse(
      [listing("A", "Val Thorens, France", "1 Mar"), listing("B", "Obscureville, AT", "1 Mar")], 3,
    );
    expect(llm.requests[0]?.user).toContain('["Obscureville, AT"]'); // only the unknown resort is estimated
    expect(hints).toEqual([
      ["Val Thorens, France", { latitude: 45.298, longitude: 6.58, elevationM: 3230, elevationSource: "resort-facts" }],
      ["Obscureville, AT", { elevationM: 2100, elevationSource: "llm-estimate" }],
    ]);
    const [vt, ob] = report.climate;
    expect(vt?.elevation).toEqual({ referenceM: 3230, referenceSource: "resort-facts", baseM: 1800, baseSource: "resort-facts", verified: true });
    expect(ob?.elevation).toEqual({ referenceM: 2100, referenceSource: "llm-estimate", baseM: 1100, baseSource: "llm-estimate", verified: false });
    expect(report.notes.join(" ")).toContain('"Obscureville, AT" is an AI estimate (unverified)');
    expect(llm.requests[1]?.user).toContain('"glacier":false');
  });

  it("carries on without altitudes when the estimate call fails", async () => {
    const llm = new ScriptedLlm([JSON.stringify({ summary: "s", verdicts: [] })]);
    const failing: AltitudeEstimator = { estimate: async () => { throw new Error("quota"); } };
    const report = await new HolidayAnalyser(llm, new FakeClimate(), undefined, undefined, undefined, { altitudes: failing }).analyse([listing("A", "P", "1 Mar")], 3);
    expect(report.notes.join(" ")).toContain("Couldn't estimate resort altitudes (quota)");
    expect(report.climate[0]?.elevation?.referenceSource).toBe("geocoder");
  });

  it("gives an unverified location no altitude and no deterministic score", async () => {
    const climate: ResortDataSource = {
      lookup: async (q, month) => ({ ...climateFor(q, month), elevationM: null, years: [], locationConfidence: "unverified" }),
    };
    const llm = new ScriptedLlm([JSON.stringify({
      summary: "s", verdicts: [{ index: 0, snowScore: 6, snowAdjustment: 1, confidence: "low", reasoning: "", valueNotes: "", redFlags: [] }],
    })]);
    const report = await new HolidayAnalyser(llm, climate).analyse([listing("A", "Somewhere, X", "1 Mar")], 3);
    expect(report.climate[0]?.elevation).toBeUndefined();
    expect(report.verdicts[0]?.snow).toMatchObject({ method: "llm-only", finalScore: 6 });
    expect(report.notes.join(" ")).toContain("Couldn't confirm where");
  });

  it("recomputes the same deterministic score when retrying failed listings", async () => {
    const llm = new ScriptedLlm([
      JSON.stringify({ summary: "s", verdicts: [] }),
      JSON.stringify({ summary: "r", verdicts: [{ index: 0, snowAdjustment: 0.5, adjustmentReason: "x", confidence: "low", reasoning: "", valueNotes: "", redFlags: [] }] }),
    ]);
    const analyser = new HolidayAnalyser(llm, new FakeClimate());
    const report = await analyser.analyse([listing("A", "Valfréjus, France", "1 Mar")], 3);
    expect(report.verdicts).toHaveLength(0);
    const retried = await analyser.retry(report, [0]);
    expect(retried.verdicts[0]?.snow).toMatchObject({ method: "deterministic+llm", baseScore: 5.3, finalScore: 5.8 });
  });

  it("skips weather when the month is unknown, and says so", async () => {
    const llm = new ScriptedLlm([JSON.stringify({ summary: "s", verdicts: [] })]);
    const climate = new FakeClimate();
    const report = await new HolidayAnalyser(llm, climate).analyse([listing("A", "X", null)], null);
    expect(climate.asked).toEqual([]);
    expect(report.notes.join(" ")).toContain("travel month");
  });

  it("analyses every listing by batching, keeping page-wide indexes", async () => {
    const verdictsFor = (indexes: number[]): string =>
      JSON.stringify({
        summary: `S${indexes[0]}`,
        verdicts: indexes.map((index) => ({
          index, snowScore: 6, confidence: "medium", reasoning: `r${index}`, valueNotes: "", redFlags: [],
        })),
      });
    // 10 listings (as on a real Sunweb results page) -> two batches of 5.
    const llm = new ScriptedLlm([verdictsFor([0, 1, 2, 3, 4]), verdictsFor([5, 6, 7, 8, 9])]);
    const ten = Array.from({ length: 10 }, (_, i) => listing(`L${i}`, "Valfréjus, France", "Sat 13 Mar | 8 days"));
    const report = await new HolidayAnalyser(llm, new FakeClimate()).analyse(ten, null);
    expect(report.listings).toHaveLength(10);
    expect(report.verdicts.map((v) => v.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(report.notes.join(" ")).not.toContain("first");
    expect(llm.requests).toHaveLength(2);
    expect(llm.requests[1]?.user).toContain('"index":5');
    expect(llm.requests[1]?.user).not.toContain('"index":4');
    expect(report.summary).toBe("S0 S5");
  });

  it("ignores verdicts that point outside the batch and reports listings with no verdict", async () => {
    const llm = new ScriptedLlm([
      JSON.stringify({ summary: "", verdicts: [{ index: 3, snowScore: 5, confidence: "low", reasoning: "", valueNotes: "", redFlags: [] }] }),
    ]);
    const report = await new HolidayAnalyser(llm, new FakeClimate()).analyse(
      [listing("A", "P", "1 Mar"), listing("B", "P", "1 Mar")], 3,
    );
    expect(report.verdicts).toHaveLength(0);
    expect(report.notes.join(" ")).toContain("No verdict returned for: A, B");
  });

  it("keeps the verdicts of batches that worked when a later batch fails, and says which one failed", async () => {
    const ok = JSON.stringify({
      summary: "S",
      verdicts: [0, 1, 2, 3, 4].map((index) => ({ index, snowScore: 6, confidence: "low", reasoning: "", valueNotes: "", redFlags: [] })),
    });
    const flaky: LlmProvider = {
      id: "flaky",
      complete: (() => {
        let call = 0;
        return async () => {
          if (++call === 2) throw new Error("gemini: couldn't reach generativelanguage.googleapis.com after 4 attempts (Failed to fetch).");
          return ok;
        };
      })(),
    };
    const twenty = Array.from({ length: 10 }, (_, i) => listing(`L${i}`, "Valfréjus, France", "Sat 13 Mar"));
    const seen: string[] = [];
    const report = await new HolidayAnalyser(flaky, new FakeClimate(), (t) => seen.push(t)).analyse(twenty, null);
    expect(report.verdicts.map((v) => v.index)).toEqual([0, 1, 2, 3, 4]);
    expect(report.listings).toHaveLength(10); // unrated listings are still shown
    expect(report.notes.join(" ")).toContain("Listings 6–10 (batch 2 of 2) could not be rated");
    expect(report.notes.join(" ")).toContain("Failed to fetch");
    expect(seen).toEqual(["Rating listings 1–5 of 10…", "Rating listings 6–10 of 10…"]);
  });

  it("stops after two failed batches in a row, and throws if nothing could be rated", async () => {
    const down: LlmProvider = { id: "down", complete: async () => { throw new Error("offline"); } };
    const many = Array.from({ length: 20 }, (_, i) => listing(`L${i}`, "P", "1 Mar"));
    await expect(new HolidayAnalyser(down, new FakeClimate()).analyse(many, 3)).rejects.toThrow(/could not rate any listings: offline/);
    let calls = 0;
    const counting: LlmProvider = { id: "c", complete: async () => { calls++; throw new Error("offline"); } };
    await new HolidayAnalyser(counting, new FakeClimate()).analyse(many, 3).catch(() => undefined);
    expect(calls).toBe(2);
  });

  it("looks up resort weather a few at a time, not all at once", async () => {
    let active = 0;
    let peak = 0;
    const slow: ResortDataSource = {
      async lookup(q, month) {
        peak = Math.max(peak, ++active);
        await new Promise((r) => setTimeout(r, 2));
        active--;
        return climateFor(q, month);
      },
    };
    const llm = new ScriptedLlm(Array.from({ length: 4 }, () => JSON.stringify({ summary: "", verdicts: [] })));
    const resorts = Array.from({ length: 20 }, (_, i) => listing(`L${i}`, `Resort${i}, France`, "1 Mar"));
    await new HolidayAnalyser(llm, slow).analyse(resorts, 3);
    expect(peak).toBeLessThanOrEqual(4);
  });

  it("still caps a very long page", async () => {
    const llm = new ScriptedLlm(Array.from({ length: 6 }, () => JSON.stringify({ summary: "", verdicts: [] })));
    const many = Array.from({ length: 40 }, (_, i) => listing(`L${i}`, "P", "1 Mar"));
    const report = await new HolidayAnalyser(llm, new FakeClimate()).analyse(many, 3);
    expect(report.listings).toHaveLength(30);
    expect(report.notes[0]).toContain("first 30 of 40");
  });
});

/** In-memory "tab": runs the real sampler and extractor against the fixture. */
class FixtureGateway implements PageGateway {
  samples = 0;
  extracts = 0;
  constructor(private doc: Document) {}
  swap(doc: Document): void { this.doc = doc; }
  async sample() {
    this.samples++;
    return new PageSampler(new CardFinder(), new DomReducer()).sample(this.doc, new URL("https://www.sunweb.co.uk/ski-holidays"));
  }
  async extract(_tab: number, schema: ExtractionSchema) {
    this.extracts++;
    return new SchemaExtractor().extract(this.doc, schema);
  }
}

describe("AnalysisService (end to end with fakes)", () => {
  const validator = new SchemaValidator();
  const verdicts = JSON.stringify({ summary: "S", verdicts: [{ index: 0, snowScore: 7, confidence: "medium", reasoning: "r", valueNotes: "v", redFlags: [] }] });

  function build(llm: ScriptedLlm, gateway: FixtureGateway, store: Map<string, unknown>, progress: string[]) {
    return new AnalysisService({
      settings: { load: async () => ({ provider: "anthropic", apiKey: "k", model: "" }), save: async () => undefined },
      cache: new SchemaCache(
        { get: async (k) => store.get(k), set: async (k, v) => void store.set(k, v), remove: async (k) => void store.delete(k) },
        validator,
      ),
      gateway,
      climate: new FakeClimate(),
      validator,
      createLlm: () => llm,
      progress: (t) => progress.push(t),
      debug: new NullDebugSink(),
    });
  }

  it("learns once, then reuses the cached schema with no discovery LLM call", async () => {
    const store = new Map<string, unknown>();
    const gateway = new FixtureGateway(loadFixture("sunweb-like.html"));
    const progress: string[] = [];

    const llm1 = new ScriptedLlm([JSON.stringify(GOOD_SCHEMA), verdicts]);
    const first = await build(llm1, gateway, store, progress).analyse(1, null, false);
    expect(llm1.requests).toHaveLength(2); // discovery + analysis
    expect(first.listings).toHaveLength(4);
    expect(first.month).toBe(3);
    expect(store.has("schema:www.sunweb.co.uk/ski-holidays")).toBe(true);

    const llm2 = new ScriptedLlm([verdicts]);
    await build(llm2, gateway, store, progress).analyse(1, null, false);
    expect(llm2.requests).toHaveLength(1); // analysis only
    expect(progress.some((p) => p.includes("learned earlier"))).toBe(true);
  });

  it("re-learns automatically when a cached schema stops working", async () => {
    const store = new Map<string, unknown>();
    store.set("schema:www.sunweb.co.uk/ski-holidays", { card: ".gone", fields: { name: "h3", price: ".price" } });
    const llm = new ScriptedLlm([JSON.stringify(GOOD_SCHEMA), verdicts]);
    const progress: string[] = [];
    const report = await build(llm, new FixtureGateway(loadFixture("sunweb-like.html")), store, progress).analyse(1, 3, false);
    expect(report.listings).toHaveLength(4);
    expect(progress.some((p) => p.includes("changed"))).toBe(true);
    expect((store.get("schema:www.sunweb.co.uk/ski-holidays") as ExtractionSchema).card).toBe("article.result-card");
  });

  it("explains itself when there are no listings or no settings", async () => {
    const empty = new FixtureGateway(new DOMParser().parseFromString("<p>hello</p>", "text/html"));
    await expect(build(new ScriptedLlm([]), empty, new Map(), []).analyse(1, null, false)).rejects.toThrow(/couldn't find/);
    const svc = new AnalysisService({
      settings: { load: async () => null, save: async () => undefined },
      cache: new SchemaCache({ get: async () => undefined, set: async () => undefined, remove: async () => undefined }, validator),
      gateway: empty, climate: new FakeClimate(), validator, createLlm: () => new ScriptedLlm([]), progress: () => undefined, debug: new NullDebugSink(),
    });
    await expect(svc.analyse(1, null, false)).rejects.toThrow(/API key/);
  });
});
