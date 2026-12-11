import { countryFromLocation, normaliseLocation } from "../resorts/curatedProvider";
import type { SnowSureConditions } from "../types";
import { asNumber, asRecord, asString } from "../util";

/*
 * Tolerant readers for SnowSure's public REST API (https://www.snowsure.ai/api/v1, OpenAPI at /openapi.json).
 *
 * The endpoints, status codes and a few field names (snow.last7dCm, forecast.total14dCm, data.months,
 * meta.withheld, the { value, source, observedAt, confidence } envelope, the top-level credits object) come
 * from SnowSure's published spec. The exact names of the elevation and monthly-norm fields could NOT be read
 * from the spec, so each value is looked up under several plausible names. Every raw reply is written to the
 * debug log ("snowsure-response") so the names can be confirmed from a real run and the lists trimmed.
 */

/** One resort in SnowSure's catalogue. */
export interface CatalogEntry {
  readonly slug: string;
  readonly name: string;
  /** ISO alpha-2 when it can be told, else null. */
  readonly country: string | null;
}

/** What the resort-detail endpoint gave us. */
export interface ResortDetail {
  readonly name: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly topM: number | null;
  readonly baseM: number | null;
  readonly conditions: SnowSureConditions | null;
  readonly credits: readonly string[];
}

/** Mean snowfall for one calendar month. */
export interface MonthNorm {
  readonly month: number;
  readonly snowfallCm: number;
  readonly seasons: number | null;
}

const TOP_KEYS = [
  "topElevationM", "summitElevationM", "summitM", "topM", "topAltitudeM", "elevationTopM",
  "elevation.topM", "elevation.summitM", "elevation.top", "elevation.summit", "elevations.topM", "elevations.summitM",
  "resort.topElevationM", "resort.summitElevationM", "resort.elevation.topM", "resort.elevation.summitM",
];
const BASE_KEYS = [
  "baseElevationM", "baseM", "baseAltitudeM", "elevationBaseM",
  "elevation.baseM", "elevation.base", "elevations.baseM", "resort.baseElevationM", "resort.elevation.baseM",
];
const LAT_KEYS = ["latitude", "lat", "location.latitude", "location.lat", "coordinates.latitude", "coordinates.lat", "resort.latitude"];
const LON_KEYS = ["longitude", "lng", "lon", "location.longitude", "location.lng", "location.lon", "coordinates.longitude", "coordinates.lng", "resort.longitude"];
const BASE_DEPTH_KEYS = ["conditions.baseDepthCm", "conditions.baseCm", "conditions.snowDepthCm", "snow.baseDepthCm", "snow.baseCm", "snow.depthCm", "baseDepthCm"];
const LAST7_KEYS = ["snow.last7dCm", "conditions.last7dCm", "last7dCm"];
const FORECAST14_KEYS = ["conditions.forecast14dCm", "forecast.total14dCm", "total14dCm", "forecast14dCm"];
const MONTH_SNOW_KEYS = ["meanCm", "snowfallCm", "meanSnowfallCm", "avgCm", "averageCm", "normalCm", "medianCm", "p50Cm", "p50", "cm", "snowfall.meanCm", "snowfall.cm"];
const SEASON_KEYS = ["seasons", "years", "nYears", "sampleYears", "n"];

/** The payload under `data` when the reply uses the { data, meta, credits } envelope, else the reply itself. */
export function payloadOf(reply: unknown): Record<string, unknown> | null {
  const root = asRecord(reply);
  return asRecord(root?.["data"]) ?? root;
}

/** A number at a dotted path; a { value } envelope is unwrapped. */
function numberAt(obj: Record<string, unknown> | null, path: string): number | null {
  let node: unknown = obj;
  for (const part of path.split(".")) node = asRecord(node)?.[part];
  const direct = asNumber(node);
  if (direct !== null) return direct;
  return asNumber(asRecord(node)?.["value"]);
}

function firstNumber(obj: Record<string, unknown> | null, paths: readonly string[]): number | null {
  for (const p of paths) {
    const n = numberAt(obj, p);
    if (n !== null) return n;
  }
  return null;
}

/** Upstream credit lines from the reply's top-level `credits` (strings anywhere inside it), at most five. */
export function creditsOf(reply: unknown): string[] {
  const out: string[] = [];
  const walk = (node: unknown, depth: number): void => {
    if (out.length >= 5 || depth > 3) return;
    const s = asString(node);
    if (s !== null) {
      if (s.trim() !== "" && !out.includes(s.trim())) out.push(s.trim().slice(0, 160));
      return;
    }
    if (Array.isArray(node)) for (const item of node as unknown[]) walk(item, depth + 1);
    else {
      const r = asRecord(node);
      if (r) for (const v of Object.values(r)) walk(v, depth + 1);
    }
  };
  walk(asRecord(reply)?.["credits"], 0);
  return out;
}

const countryCode = (raw: string | null): string | null => {
  if (raw === null) return null;
  if (/^[A-Za-z]{2}$/.test(raw.trim())) return raw.trim().toUpperCase();
  return countryFromLocation(raw) ?? null;
};

/** The resort list from GET /api/v1/resorts; entries without a slug and name are dropped. */
export function parseCatalog(reply: unknown): { entries: CatalogEntry[]; nextCursor: string | null } {
  const root = asRecord(reply);
  const data = root?.["data"];
  const list = Array.isArray(reply) ? reply
    : Array.isArray(data) ? data
      : asRecord(data)?.["resorts"] ?? root?.["resorts"];
  const entries: CatalogEntry[] = [];
  if (Array.isArray(list)) {
    for (const item of list as unknown[]) {
      const r = asRecord(item);
      const slug = asString(r?.["slug"]);
      const name = asString(r?.["name"]);
      if (!r || !slug || !name) continue;
      entries.push({ slug, name, country: countryCode(asString(r["countryCode"]) ?? asString(r["country"])) });
    }
  }
  const meta = asRecord(root?.["meta"]);
  const nextCursor = asString(meta?.["nextCursor"]) ?? asString(meta?.["cursor"]) ?? asString(root?.["nextCursor"]);
  return { entries, nextCursor };
}

/** Plausible lift-served altitude, else null (a value in feet or a bad field would fail this). */
const altitude = (n: number | null): number | null => (n !== null && n >= 200 && n <= 4500 ? Math.round(n) : null);
const depth = (n: number | null): number | null => (n !== null && n >= 0 && n <= 2000 ? Math.round(n) : null);

export function parseResortDetail(reply: unknown): ResortDetail {
  const data = payloadOf(reply);
  const resort = asRecord(data?.["resort"]) ?? data;
  const latitude = firstNumber(data, LAT_KEYS);
  const longitude = firstNumber(data, LON_KEYS);
  const topM = altitude(firstNumber(data, TOP_KEYS));
  const baseRaw = altitude(firstNumber(data, BASE_KEYS));
  const conditions: SnowSureConditions = {
    baseDepthCm: depth(firstNumber(data, BASE_DEPTH_KEYS)),
    last7dCm: depth(firstNumber(data, LAST7_KEYS)),
    forecast14dCm: depth(firstNumber(data, FORECAST14_KEYS)),
  };
  const anyCondition = conditions.baseDepthCm !== null || conditions.last7dCm !== null || conditions.forecast14dCm !== null;
  return {
    name: asString(resort?.["name"]),
    latitude: latitude !== null && Math.abs(latitude) <= 90 ? latitude : null,
    longitude: longitude !== null && Math.abs(longitude) <= 180 ? longitude : null,
    topM,
    baseM: baseRaw !== null && topM !== null && baseRaw >= topM ? null : baseRaw,
    conditions: anyCondition ? conditions : null,
    credits: creditsOf(reply),
  };
}

const MONTH_WORDS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function monthNumber(raw: unknown): number | null {
  const n = asNumber(raw);
  if (n !== null) return Number.isInteger(n) && n >= 1 && n <= 12 ? n : null;
  const s = asString(raw)?.toLowerCase() ?? "";
  const iso = /^\d{4}-(\d{2})/.exec(s);
  if (iso?.[1]) return monthNumber(Number.parseInt(iso[1], 10));
  const idx = MONTH_WORDS.indexOf(s.slice(0, 3));
  return idx === -1 ? null : idx + 1;
}

/** Monthly norms from GET /api/v1/resorts/{slug}/monthly-snow. Empty when SnowSure withheld them. */
export function parseMonthlySnow(reply: unknown): MonthNorm[] {
  const data = payloadOf(reply);
  const months = data?.["months"];
  if (!Array.isArray(months)) return [];
  const out: MonthNorm[] = [];
  for (const item of months as unknown[]) {
    const r = asRecord(item);
    const month = monthNumber(r?.["month"] ?? r?.["monthIndex"] ?? r?.["name"]);
    const cm = firstNumber(r, MONTH_SNOW_KEYS);
    if (!r || month === null || cm === null || cm < 0 || cm > 1500) continue;
    const seasons = firstNumber(r, SEASON_KEYS);
    out.push({ month, snowfallCm: Math.round(cm * 10) / 10, seasons: seasons !== null && seasons > 0 ? Math.round(seasons) : null });
  }
  return out;
}

/** Words that resort names carry in one source and not another ("Courchevel Ski Resort" vs "Courchevel"). */
const GENERIC_TAIL = /\s(ski resort|resort|ski area|ski|mountain resort)$/;

const keysFor = (entry: CatalogEntry): string[] => {
  const name = normaliseLocation(entry.name);
  const slug = normaliseLocation(entry.slug.replace(/-/g, " "));
  return [...new Set([name, name.replace(GENERIC_TAIL, ""), slug, slug.replace(GENERIC_TAIL, "")])];
};

/**
 * Finds a booking-site location ("Val Thorens, Les 3 Vallées, France") in SnowSure's catalogue.
 * Each comma-separated part is tried, left to right, as an exact (normalised) name or slug; a country in the
 * text narrows the candidates. Ambiguous matches count as no match: a wrong resort is worse than none.
 */
export class CatalogMatcher {
  private readonly byKey = new Map<string, CatalogEntry[]>();

  constructor(entries: readonly CatalogEntry[]) {
    for (const entry of entries) {
      for (const key of keysFor(entry)) {
        if (key === "") continue;
        const list = this.byKey.get(key) ?? [];
        if (!list.some((e) => e.slug === entry.slug)) list.push(entry);
        this.byKey.set(key, list);
      }
    }
  }

  get size(): number {
    return this.byKey.size;
  }

  match(location: string): CatalogEntry | null {
    const country = countryFromLocation(location);
    const parts = location.split(/[,;|]/).map((p) => normaliseLocation(p)).filter((p) => p !== "");
    for (const part of parts) {
      const found = this.byKey.get(part) ?? this.byKey.get(part.replace(GENERIC_TAIL, ""));
      if (!found) continue;
      const narrowed = country ? found.filter((e) => e.country === null || e.country === country) : found;
      if (narrowed.length === 1) return narrowed[0] ?? null;
      if (narrowed.length > 1) return null;
    }
    return null;
  }
}
