import { describe, expect, it } from "vitest";
import { HolidayAnalyser } from "../src/analysis/analyser";
import type { ClimateHint, ResortDataSource } from "../src/climate/openMeteo";
import type { DebugSink } from "../src/debug";
import { englishTranslator } from "../src/i18n/english";
import { LocaleFormat } from "../src/i18n/format";
import type { KeyValueStore } from "../src/schema/cache";
import { snowBreakdownView } from "../src/snow/breakdownView";
import { CompositeSnowSource } from "../src/snow/composite";
import { HttpFailure, JsonClient } from "../src/snow/http";
import { SnowSurePreference, snowSureGate } from "../src/snow/preference";
import { CatalogMatcher, parseCatalog, parseMonthlySnow, parseResortDetail } from "../src/snow/snowSureParse";
import { SNOWSURE_CREDIT_URL, SnowSureSource } from "../src/snow/snowSureSource";
import type { SnowDataSource, SnowSourceResult } from "../src/snow/source";
import type { ResortFacts, ResortFactsProvider } from "../src/shared/resortFacts";
import type { Listing, ResortClimate } from "../src/types";
import type { Fetcher } from "../src/util";
import { ScriptedLlm } from "./helpers";

/*
 * SnowSure replies below are FAKES shaped after SnowSure's published OpenAPI description (envelope
 * { data, meta, credits }, { value, source, ... } condition fields, snow.last7dCm, forecast.total14dCm,
 * data.months). They were not captured from the live service, which this environment cannot reach.
 */
const CATALOG = {
  data: [
    { slug: "val-thorens", name: "Val Thorens", country: "France" },
    { slug: "zermatt", name: "Zermatt", country: "Switzerland" },
    { slug: "les-deux-alpes", name: "Les Deux Alpes", country: "FR" },
    { slug: "alpe-d-huez", name: "Alpe d'Huez Ski Resort", country: "France" },
    { slug: "andorra-grandvalira", name: "Grandvalira", country: "Andorra" },
  ],
  meta: { count: 5 },
  credits: { snowsure: "Data by SnowSure.com" },
};
const VT_DETAIL = {
  data: {
    name: "Val Thorens", latitude: 45.298, longitude: 6.58,
    elevation: { topM: 3230, baseM: 1800 },
    conditions: { baseDepthCm: { value: 145, source: "reported", observedAt: "2026-12-11T07:00:00Z", confidence: "high" } },
    snow: { last7dCm: 32 },
    forecast: { total14dCm: 60 },
  },
  credits: { upstream: ["ECMWF", "Open-Meteo"] },
};
const VT_MONTHLY = {
  data: { months: [{ month: 2, meanCm: 118, years: 30 }, { month: 3, meanCm: 96.4, years: 30 }] },
  meta: { minYearsForNorm: 10, withheld: null },
};

type Route = (url: string) => Response | Promise<Response>;
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });

class Routes {
  readonly calls: string[] = [];
  constructor(private readonly routes: Record<string, Route>) {}
  readonly fetch: Fetcher = async (url) => {
    this.calls.push(url);
    const key = Object.keys(this.routes).find((k) => url.includes(k));
    const route = key ? this.routes[key] : undefined;
    return route ? route(url) : json({ error: "Resort not found" }, 404);
  };
}

class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, unknown>();
  async get(key: string): Promise<unknown> {
    return this.data.get(key);
  }
  async set(key: string, value: unknown): Promise<void> {
    this.data.set(key, JSON.parse(JSON.stringify(value)) as unknown);
  }
  async remove(key: string): Promise<void> {
    this.data.delete(key);
  }
}

class RecordingDebug implements DebugSink {
  readonly events: { kind: string; data: unknown }[] = [];
  begin(): void {}
  record(kind: string, data: unknown): void {
    this.events.push({ kind, data });
  }
}

const noSleep = { maxAttempts: 3, baseDelayMs: 1000, sleep: async (): Promise<void> => undefined };
const happy = (): Routes => new Routes({
  "/api/v1/resorts?": () => json(CATALOG),
  "/api/v1/resorts/val-thorens/monthly-snow": () => json(VT_MONTHLY),
  "/api/v1/resorts/val-thorens": () => json(VT_DETAIL),
});

function source(routes: Routes, opts: { enabled?: boolean; store?: KeyValueStore; now?: () => number; debug?: DebugSink } = {}): SnowSureSource {
  return new SnowSureSource({
    client: new JsonClient(routes.fetch, { timeoutMs: 1000, retry: noSleep }),
    cache: opts.store ?? new MemoryStore(),
    isEnabled: async () => opts.enabled ?? true,
    now: opts.now ?? (() => Date.parse("2026-12-11T12:00:00Z")),
    ...(opts.debug ? { debug: opts.debug } : {}),
  });
}

describe("SnowSure parsing", () => {
  it("reads the catalogue, normalising country names to codes", () => {
    expect(parseCatalog(CATALOG).entries[0]).toEqual({ slug: "val-thorens", name: "Val Thorens", country: "FR" });
    expect(parseCatalog({ data: [{ slug: "x" }, { name: "no slug" }] }).entries).toEqual([]);
  });

  it("reads resort detail through the { value } envelope and rejects implausible altitudes", () => {
    const d = parseResortDetail(VT_DETAIL);
    expect(d).toMatchObject({ latitude: 45.298, longitude: 6.58, topM: 3230, baseM: 1800 });
    expect(d.conditions).toEqual({ baseDepthCm: 145, last7dCm: 32, forecast14dCm: 60 });
    expect(d.credits).toEqual(["ECMWF", "Open-Meteo"]);
    // 10597 is Val Thorens' top in feet: not a metre value, so dropped rather than trusted.
    expect(parseResortDetail({ data: { topElevationM: 10597 } }).topM).toBeNull();
    expect(parseResortDetail({ data: {} }).conditions).toBeNull();
  });

  it("reads monthly norms by number or name and ignores withheld or junk rows", () => {
    expect(parseMonthlySnow(VT_MONTHLY)).toEqual([{ month: 2, snowfallCm: 118, seasons: 30 }, { month: 3, snowfallCm: 96.4, seasons: 30 }]);
    expect(parseMonthlySnow({ data: { months: [{ month: "March", avgCm: 80 }, { month: 13, meanCm: 5 }, { month: 1 }] } }))
      .toEqual([{ month: 3, snowfallCm: 80, seasons: null }]);
    expect(parseMonthlySnow({ data: { months: [] }, meta: { withheld: 4 } })).toEqual([]);
  });

  it("matches booking-site locations to one catalogue entry, or none when unsure", () => {
    const m = new CatalogMatcher(parseCatalog(CATALOG).entries);
    expect(m.match("Val Thorens, Les 3 Vallées, France")?.slug).toBe("val-thorens");
    expect(m.match("Alpe d'Huez, France")?.slug).toBe("alpe-d-huez"); // "Ski Resort" suffix ignored
    expect(m.match("Les Deux Alpes, Isère")?.slug).toBe("les-deux-alpes");
    expect(m.match("Zermatt, France")).toBeNull(); // wrong country: no guess
    expect(m.match("Obscureville, Austria")).toBeNull();
    const twins = new CatalogMatcher([{ slug: "a", name: "Valloire", country: "FR" }, { slug: "b", name: "Valloire", country: "FR" }]);
    expect(twins.match("Valloire, France")).toBeNull(); // ambiguous
  });
});

describe("JsonClient", () => {
  it("retries busy replies with backoff and honours Retry-After", async () => {
    const waits: number[] = [];
    let n = 0;
    const client = new JsonClient(async () => (++n < 3 ? new Response("busy", { status: 503, headers: { "retry-after": "4" } }) : json({ ok: 1 })), {
      timeoutMs: 1000, retry: { maxAttempts: 3, baseDelayMs: 1000, sleep: async (ms) => { waits.push(ms); } },
    });
    expect(await client.get("https://x")).toEqual({ ok: 1 });
    expect(waits).toEqual([4000, 4000]);
  });

  it("does not retry a 404, and times out a hung request", async () => {
    let n = 0;
    const notFound = new JsonClient(async () => { n++; return json({}, 404); }, { timeoutMs: 1000, retry: noSleep });
    await expect(notFound.get("https://x")).rejects.toMatchObject({ kind: "not-found" });
    expect(n).toBe(1);
    const hung: Fetcher = (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    });
    const slow = new JsonClient(hung, { timeoutMs: 5, retry: { ...noSleep, maxAttempts: 1 } });
    const err = await slow.get("https://x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpFailure);
    expect((err as HttpFailure).kind).toBe("timeout");
  });
});

describe("SnowSureSource", () => {
  it("returns a full snapshot on success and logs raw replies for checking field names", async () => {
    const routes = happy();
    const debug = new RecordingDebug();
    const result = await source(routes, { debug }).lookup("Val Thorens, France", 3);
    expect(result.kind).toBe("found");
    if (result.kind !== "found") return;
    expect(result.snapshot).toMatchObject({
      slug: "val-thorens", name: "Val Thorens", url: SNOWSURE_CREDIT_URL, topM: 3230, baseM: 1800,
      monthlySnowfallCm: 96.4, monthlySeasons: 30, conditions: { baseDepthCm: 145, last7dCm: 32, forecast14dCm: 60 },
    });
    expect(debug.events.filter((e) => e.kind === "snowsure-response")).toHaveLength(3);
    // Only SnowSure's own slug is sent, never the page's location text.
    expect(routes.calls.every((u) => !u.includes("France"))).toBe(true);
  });

  it("keeps partial data when one endpoint fails", async () => {
    const routes = new Routes({
      "/api/v1/resorts?": () => json(CATALOG),
      "/api/v1/resorts/val-thorens/monthly-snow": () => json({ error: "down" }, 503),
      "/api/v1/resorts/val-thorens": () => json(VT_DETAIL),
    });
    const result = await source(routes).lookup("Val Thorens", 3);
    expect(result.kind).toBe("found");
    if (result.kind !== "found") return;
    expect(result.snapshot.topM).toBe(3230);
    expect(result.snapshot.monthlySnowfallCm).toBeNull();
    expect(routes.calls.filter((u) => u.includes("monthly-snow"))).toHaveLength(3); // retried
  });

  it("says unknown-resort for a location it doesn't list, or a slug it 404s", async () => {
    expect((await source(happy()).lookup("Obscureville, Austria", 3)).kind).toBe("unknown-resort");
    const routes = new Routes({ "/api/v1/resorts?": () => json(CATALOG) });
    expect((await source(routes).lookup("Zermatt, Switzerland", 3)).kind).toBe("unknown-resort");
  });

  it("reports an outage after retries, then stops asking for a while", async () => {
    let t = Date.parse("2026-12-11T12:00:00Z");
    const routes = new Routes({ "/api/v1/resorts": () => json({}, 503) });
    const s = source(routes, { now: () => t });
    expect(await s.lookup("Val Thorens", 3)).toMatchObject({ kind: "unavailable" });
    expect(routes.calls).toHaveLength(3);
    expect((await s.lookup("Zermatt", 3)).kind).toBe("unavailable");
    expect(routes.calls).toHaveLength(3); // cooling down: no new requests
    t += 6 * 60_000;
    await s.lookup("Zermatt", 3);
    expect(routes.calls.length).toBeGreaterThan(3);
  });

  it("sends nothing when switched off", async () => {
    const routes = happy();
    expect((await source(routes, { enabled: false }).lookup("Val Thorens", 3)).kind).toBe("off");
    expect(routes.calls).toEqual([]);
  });

  it("caches replies, and falls back to a stale cache entry when SnowSure is down", async () => {
    let t = Date.parse("2026-12-11T12:00:00Z");
    const store = new MemoryStore();
    const first = happy();
    await source(first, { store, now: () => t }).lookup("Val Thorens", 3);
    const second = happy();
    await source(second, { store, now: () => t }).lookup("Val Thorens", 2);
    expect(second.calls).toEqual([]); // catalogue, detail and monthly all cached

    t += 8 * 24 * 3_600_000; // everything stale
    const down = new Routes({ "/api/v1": () => json({}, 503) });
    const result = await source(down, { store, now: () => t }).lookup("Val Thorens", 3);
    expect(result.kind).toBe("found");
    if (result.kind === "found") expect(result.snapshot.monthlySnowfallCm).toBe(96.4);
  });
});

/* Composite + score: provenance and fallback. */

const omClimate = (resort: string, month: number, hint: ClimateHint): ResortClimate => ({
  resort, latitude: hint.latitude ?? 45, longitude: hint.longitude ?? 6, elevationM: hint.elevationM ?? 1500, month,
  years: [{ year: 2025, snowfallCm: 40, meanTempC: -4, daysBelowFreezing: 25, days: 31, daysWithSnowDepth: 28, meanFreezingLevelM: 1900 }],
});

class FakeOpenMeteo implements ResortDataSource {
  readonly hints: ClimateHint[] = [];
  constructor(private readonly known = true) {}
  async lookup(q: string, month: number, hint: ClimateHint = {}): Promise<ResortClimate | null> {
    this.hints.push(hint);
    return this.known ? omClimate(q, month, hint) : null;
  }
}

class FixedSource implements SnowDataSource {
  readonly id = "fixed";
  constructor(private readonly result: SnowSourceResult) {}
  async lookup(): Promise<SnowSourceResult> {
    return this.result;
  }
}

const listing = (name: string, location: string): Listing => ({
  name, location, dates: "Sat 14 Mar", board: null, priceText: "£1", price: 1, currency: "GBP", extras: {},
});

async function snapshotFor(location: string) {
  const r = await source(happy()).lookup(location, 3);
  if (r.kind !== "found") throw new Error("expected a snapshot");
  return r.snapshot;
}

describe("CompositeSnowSource with the snow score", () => {
  const reply = (adjustment = 0): string => JSON.stringify({ summary: "s", verdicts: [{ index: 0, snowAdjustment: adjustment, confidence: "medium", reasoning: "r", valueNotes: "v", redFlags: [] }] });

  it("records which source supplied each score input", async () => {
    const om = new FakeOpenMeteo();
    const climate = new CompositeSnowSource(om, new FixedSource({ kind: "found", snapshot: await snapshotFor("Val Thorens") }));
    const report = await new HolidayAnalyser(new ScriptedLlm([reply(0.5)]), climate).analyse([listing("A", "Val Thorens, France")], 3);
    // SnowSure's top altitude sets the downscaling height, its coordinates replace geocoding.
    expect(om.hints[0]).toMatchObject({ latitude: 45.298, longitude: 6.58, elevationM: 3230, elevationSource: "snowsure", locationConfidence: "likely" });
    const c = report.climate[0];
    expect(c?.snowSureStatus).toBe("used");
    expect(c?.elevation).toMatchObject({ referenceM: 3230, referenceSource: "snowsure", baseM: 1800, verified: false });
    const comps = report.verdicts[0]?.snow?.breakdown?.components ?? [];
    const sourceOf = Object.fromEntries(comps.map((x) => [x.id, x.source]));
    expect(sourceOf).toEqual({ altitude: "snowsure", coldDays: "open-meteo", snowfall: "snowsure", snowCover: "open-meteo", freezingLevel: "open-meteo" });
    expect(comps.find((x) => x.id === "snowfall")).toMatchObject({ value: 96.4 });
    expect(comps.find((x) => x.id === "snowfall")?.detail).toContain("over 30 seasons (SnowSure)");
    expect(report.notes.join(" ")).toContain('"Val Thorens, France" comes from SnowSure');
  });

  it("curated altitudes still beat SnowSure's", async () => {
    const VT: ResortFacts = {
      id: "val-thorens", name: "Val Thorens", country: "FR", skiArea: null, latitude: 45.3, longitude: 6.58,
      villageAltitudeM: 2300, baseAltitudeM: 1850, topAltitudeM: 3200, verticalDropM: 1350, glacier: false, snowmakingPercent: null, source: "test",
    };
    const facts: ResortFactsProvider = { find: () => VT };
    const om = new FakeOpenMeteo();
    const climate = new CompositeSnowSource(om, new FixedSource({ kind: "found", snapshot: await snapshotFor("Val Thorens") }));
    const report = await new HolidayAnalyser(new ScriptedLlm([reply()]), climate, undefined, undefined, undefined, { facts })
      .analyse([listing("A", "Val Thorens, France")], 3);
    expect(om.hints[0]).toMatchObject({ latitude: 45.3, elevationM: 3200, elevationSource: "resort-facts" });
    expect(report.climate[0]?.elevation).toMatchObject({ referenceM: 3200, referenceSource: "resort-facts", verified: true });
    const snowfall = report.verdicts[0]?.snow?.breakdown?.components.find((x) => x.id === "snowfall");
    expect(snowfall?.source).toBe("snowsure");
  });

  it("falls back to Open-Meteo alone when SnowSure is down, with one notice", async () => {
    const climate = new CompositeSnowSource(new FakeOpenMeteo(), new FixedSource({ kind: "unavailable", reason: "HTTP 503" }));
    const llm = new ScriptedLlm([JSON.stringify({ summary: "s", verdicts: [0, 1].map((index) => ({ index, snowAdjustment: 0, confidence: "low", reasoning: "", valueNotes: "", redFlags: [] })) })]);
    const report = await new HolidayAnalyser(llm, climate).analyse([listing("A", "Zermatt"), listing("B", "Val Thorens")], 3);
    const down = (report.notices ?? []).filter((n) => n.id === "snowsure-down");
    expect(down).toHaveLength(1);
    expect(down[0]?.text).toContain("Zermatt, Val Thorens");
    const comps = report.verdicts[0]?.snow?.breakdown?.components ?? [];
    expect(comps.find((x) => x.id === "snowfall")).toMatchObject({ source: "open-meteo", value: 40 });
    expect(report.climate[0]?.snowSure).toBeUndefined();
  });

  it("notes resorts SnowSure doesn't know, and treats a throwing source as an outage", async () => {
    const unknown = new CompositeSnowSource(new FakeOpenMeteo(), new FixedSource({ kind: "unknown-resort" }));
    const report = await new HolidayAnalyser(new ScriptedLlm([reply()]), unknown).analyse([listing("A", "Obscureville")], 3);
    expect(report.notes.join(" ")).toContain("SnowSure doesn't list \"Obscureville\"");
    const throwing: SnowDataSource = { id: "x", lookup: async () => { throw new Error("boom"); } };
    const c = await new CompositeSnowSource(new FakeOpenMeteo(), throwing).lookup("X", 3);
    expect(c?.snowSureStatus).toBe("unavailable");
    expect(c?.years).toHaveLength(1);
  });

  it("uses SnowSure alone when Open-Meteo has nothing but SnowSure placed the resort", async () => {
    const snapshot = await snapshotFor("Val Thorens");
    const c = await new CompositeSnowSource(new FakeOpenMeteo(false), new FixedSource({ kind: "found", snapshot })).lookup("Val Thorens", 3);
    expect(c).toMatchObject({ latitude: 45.298, years: [], snowSureStatus: "used", locationConfidence: "likely" });
    expect(await new CompositeSnowSource(new FakeOpenMeteo(false), new FixedSource({ kind: "off" })).lookup("X", 3)).toBeNull();
  });

  it("is reproducible: a retry rescored from the stored report gives the same breakdown", async () => {
    const climate = new CompositeSnowSource(new FakeOpenMeteo(), new FixedSource({ kind: "found", snapshot: await snapshotFor("Val Thorens") }));
    const report = await new HolidayAnalyser(new ScriptedLlm([reply()]), climate).analyse([listing("A", "Val Thorens")], 3);
    const again = await new HolidayAnalyser(new ScriptedLlm([reply()]), new FakeOpenMeteo(false)).retry(report, [0]);
    expect(again.verdicts[0]?.snow?.breakdown).toEqual(report.verdicts[0]?.snow?.breakdown);
  });

  it("shows SnowSure's current report to the AI as context", async () => {
    const llm = new ScriptedLlm([reply()]);
    const climate = new CompositeSnowSource(new FakeOpenMeteo(), new FixedSource({ kind: "found", snapshot: await snapshotFor("Val Thorens") }));
    await new HolidayAnalyser(llm, climate).analyse([listing("A", "Val Thorens")], 3);
    expect(llm.requests[0]?.user).toContain('"currentConditionsSnowSure":{"baseDepthCm":145,"last7dCm":32,"forecast14dCm":60}');
  });
});

describe("SnowSure opt-in and panel view", () => {
  it("is on only with both the setting and the permission", async () => {
    const data: Record<string, unknown> = {};
    const pref = new SnowSurePreference({
      get: async (k) => ({ [k]: data[k] }), set: async (items) => { Object.assign(data, items); }, remove: async () => undefined,
    });
    expect(await pref.enabled()).toBe(false); // off by default
    await pref.setEnabled(true);
    expect(await snowSureGate(pref, async () => true)()).toBe(true);
    expect(await snowSureGate(pref, async () => false)()).toBe(false);
    expect(await snowSureGate(pref, async () => { throw new Error("no api"); })()).toBe(false);
  });

  it("lists each input's source and keeps the SnowSure credit visible outside the collapsed part", async () => {
    const climate = new CompositeSnowSource(new FakeOpenMeteo(), new FixedSource({ kind: "found", snapshot: await snapshotFor("Val Thorens") }));
    const reply = JSON.stringify({ summary: "s", verdicts: [{ index: 0, snowAdjustment: 0, confidence: "low", reasoning: "", valueNotes: "", redFlags: [] }] });
    const report = await new HolidayAnalyser(new ScriptedLlm([reply]), climate).analyse([listing("A", "Val Thorens")], 3);
    const tr = englishTranslator();
    const view = snowBreakdownView(document, tr, new LocaleFormat(tr), report.verdicts[0]?.snow, report.climate[0]);
    expect(view).not.toBeNull();
    const text = view?.textContent ?? "";
    expect(text).toContain("(SnowSure)");
    expect(text).toContain("(Open-Meteo)");
    expect(text).toContain("snow-score/1");
    const link = view?.querySelector<HTMLAnchorElement>(":scope > p a");
    expect(link?.textContent).toBe("Data by SnowSure.com");
    expect(link?.href).toBe(SNOWSURE_CREDIT_URL);
    expect(snowBreakdownView(document, tr, new LocaleFormat(tr), undefined, undefined)).toBeNull();
  });
});
