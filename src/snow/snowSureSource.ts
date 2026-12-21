import type { DebugSink } from "../debug";
import type { KeyValueStore } from "../schema/cache";
import type { SnowSureSnapshot } from "../types";
import { asNumber, asRecord } from "../util";
import { HttpFailure, type JsonClient } from "./http";
import type { SnowDataSource, SnowSourceResult } from "./source";
import {
  CatalogMatcher, parseCatalog, parseMonthlySnow, parseResortDetail,
  type CatalogEntry, type MonthNorm, type ResortDetail,
} from "./snowSureParse";

/** The host the optional permission covers. */
export const SNOWSURE_ORIGIN = "https://www.snowsure.ai";
export const SNOWSURE_PERMISSION = `${SNOWSURE_ORIGIN}/*`;
/** SnowSure's terms ask for this credit, linked, wherever its data is shown. */
export const SNOWSURE_CREDIT_URL = "https://snowsure.com/";

const HOUR = 3_600_000;
/** The resort list changes rarely. */
const CATALOG_TTL_MS = 7 * 24 * HOUR;
/** Current conditions go stale within hours. */
const DETAIL_TTL_MS = 6 * HOUR;
/** Climatology barely changes within a season. */
const MONTHLY_TTL_MS = 30 * 24 * HOUR;
/** After an outage, stop asking for a while so one analysis doesn't wait on every resort's retries. */
const OUTAGE_COOLDOWN_MS = 5 * 60_000;
/** GET /api/v1/resorts pages; SnowSure lists about 480 resorts, max 1000 per page. */
const CATALOG_PAGE = 1000;
const MAX_CATALOG_PAGES = 3;
/** How much of each raw reply goes into the debug log (enough to check field names). */
const DEBUG_SAMPLE_CHARS = 3000;

export interface SnowSureSourceDeps {
  readonly client: JsonClient;
  readonly cache: KeyValueStore;
  /** True when the user switched SnowSure on and granted its host permission. Read on every lookup. */
  readonly isEnabled: () => Promise<boolean>;
  readonly now?: () => number;
  readonly debug?: DebugSink;
  readonly baseUrl?: string;
}

interface Cached<T> {
  readonly at: number;
  readonly value: T;
}

/**
 * SnowSure (snowsure.ai) as an optional, supplementary snow-data source. Sends SnowSure only resort slugs
 * picked from its own catalogue (never the page, the listing or the user's API key), caches every reply in
 * chrome.storage.local, and reports outages instead of throwing so Open-Meteo can carry on alone.
 */
export class SnowSureSource implements SnowDataSource {
  readonly id = "snowsure";
  /** Shared by concurrent lookups so the catalogue is fetched once; cleared on failure. */
  private matcher: Promise<CatalogMatcher> | null = null;
  private downUntil = 0;
  private readonly now: () => number;
  private readonly base: string;

  constructor(private readonly deps: SnowSureSourceDeps) {
    this.now = deps.now ?? Date.now;
    this.base = `${deps.baseUrl ?? SNOWSURE_ORIGIN}/api/v1`;
  }

  async lookup(location: string, month: number): Promise<SnowSourceResult> {
    if (!(await this.deps.isEnabled())) return { kind: "off" };
    if (this.now() < this.downUntil) return { kind: "unavailable", reason: "SnowSure failed recently; not retrying yet" };
    let entry: CatalogEntry | null;
    try {
      entry = (await this.catalog()).match(location);
    } catch (err) {
      return this.outage(err);
    }
    this.deps.debug?.record("snowsure-match", { location, slug: entry?.slug ?? null });
    if (!entry) return { kind: "unknown-resort" };

    const slug = encodeURIComponent(entry.slug);
    const [detail, monthly] = await Promise.allSettled([
      this.cached(`snowsure:resort:${entry.slug}`, DETAIL_TTL_MS, readDetail, async () => parseResortDetail(await this.get(`${this.base}/resorts/${slug}`))),
      this.cached(`snowsure:monthly:${entry.slug}`, MONTHLY_TTL_MS, readMonths, async () => parseMonthlySnow(await this.get(`${this.base}/resorts/${slug}/monthly-snow`))),
    ]);
    const failures = [detail, monthly].filter((r): r is PromiseRejectedResult => r.status === "rejected").map((r) => r.reason as unknown);
    // A 404 is SnowSure saying the catalogue entry has no detail: treat as unknown, not an outage.
    if (failures.some((e) => e instanceof HttpFailure && e.kind === "not-found") && detail.status === "rejected") {
      return { kind: "unknown-resort" };
    }
    if (detail.status === "rejected" && monthly.status === "rejected") return this.outage(failures[0]);

    const d = detail.status === "fulfilled" ? detail.value : null;
    const norm = monthly.status === "fulfilled" ? monthly.value.find((m) => m.month === month) ?? null : null;
    const snapshot: SnowSureSnapshot = {
      slug: entry.slug,
      name: d?.name ?? entry.name,
      url: SNOWSURE_CREDIT_URL,
      latitude: d?.latitude ?? null,
      longitude: d?.longitude ?? null,
      topM: d?.topM ?? null,
      baseM: d?.baseM ?? null,
      monthlySnowfallCm: norm?.snowfallCm ?? null,
      monthlySeasons: norm?.seasons ?? null,
      conditions: d?.conditions ?? null,
      credits: d?.credits ?? [],
      fetchedAt: new Date(this.now()).toISOString(),
    };
    return { kind: "found", snapshot };
  }

  private outage(err: unknown): SnowSourceResult {
    this.downUntil = this.now() + OUTAGE_COOLDOWN_MS;
    const reason = err instanceof Error ? err.message : String(err);
    this.deps.debug?.record("snowsure-error", { reason });
    return { kind: "unavailable", reason };
  }

  private catalog(): Promise<CatalogMatcher> {
    this.matcher ??= this.loadCatalog().catch((err: unknown) => {
      this.matcher = null;
      throw err;
    });
    return this.matcher;
  }

  private async loadCatalog(): Promise<CatalogMatcher> {
    const entries = await this.cached("snowsure:catalog", CATALOG_TTL_MS, readCatalog, async () => {
      const all: CatalogEntry[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < MAX_CATALOG_PAGES; page++) {
        const query = new URLSearchParams({ limit: String(CATALOG_PAGE), sort: "name" });
        if (cursor) query.set("cursor", cursor);
        const parsed = parseCatalog(await this.get(`${this.base}/resorts?${query.toString()}`));
        all.push(...parsed.entries);
        cursor = parsed.nextCursor;
        if (!cursor || parsed.entries.length === 0) break;
      }
      if (all.length === 0) throw new HttpFailure("http", "SnowSure's resort list was empty or not understood");
      return all;
    });
    return new CatalogMatcher(entries);
  }

  private async get(url: string): Promise<unknown> {
    const reply = await this.deps.client.get(url);
    this.deps.debug?.record("snowsure-response", { url, sample: JSON.stringify(reply).slice(0, DEBUG_SAMPLE_CHARS) });
    return reply;
  }

  /** Reads a fresh cache entry or loads and stores a new one. A stale entry is still used if loading fails. */
  private async cached<T>(key: string, ttlMs: number, read: (raw: unknown) => T | null, load: () => Promise<T>): Promise<T> {
    const stored = asRecord(await this.deps.cache.get(key).catch(() => undefined));
    const at = asNumber(stored?.["at"]);
    const value = stored ? read(stored["value"]) : null;
    if (value !== null && at !== null && this.now() - at < ttlMs) return value;
    try {
      const fresh = await load();
      const entry: Cached<T> = { at: this.now(), value: fresh };
      await this.deps.cache.set(key, entry).catch(() => undefined);
      return fresh;
    } catch (err) {
      if (value !== null && !(err instanceof HttpFailure && err.kind === "not-found")) return value;
      throw err;
    }
  }
}

/* Cache readers: entries are re-checked on read, as stored data may come from an older version. */

function readCatalog(raw: unknown): CatalogEntry[] | null {
  if (!Array.isArray(raw)) return null;
  const parsed = parseCatalog({ data: raw }).entries;
  return parsed.length > 0 ? parsed : null;
}

function readDetail(raw: unknown): ResortDetail | null {
  const r = asRecord(raw);
  if (!r || !Array.isArray(r["credits"])) return null;
  const num = (k: string): number | null => asNumber(r[k]);
  const c = asRecord(r["conditions"]);
  return {
    name: typeof r["name"] === "string" ? r["name"] : null,
    latitude: num("latitude"),
    longitude: num("longitude"),
    topM: num("topM"),
    baseM: num("baseM"),
    conditions: c
      ? { baseDepthCm: asNumber(c["baseDepthCm"]), last7dCm: asNumber(c["last7dCm"]), forecast14dCm: asNumber(c["forecast14dCm"]) }
      : null,
    credits: (r["credits"] as unknown[]).filter((x): x is string => typeof x === "string"),
  };
}

function readMonths(raw: unknown): MonthNorm[] | null {
  if (!Array.isArray(raw)) return null;
  const out: MonthNorm[] = [];
  for (const item of raw as unknown[]) {
    const r = asRecord(item);
    const month = asNumber(r?.["month"]);
    const snowfallCm = asNumber(r?.["snowfallCm"]);
    if (month === null || snowfallCm === null) continue;
    out.push({ month, snowfallCm, seasons: asNumber(r?.["seasons"]) });
  }
  return out;
}
