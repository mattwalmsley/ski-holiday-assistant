import { countryFromLocation, normaliseLocation } from "../resorts/curatedProvider";
import type { ResortFactsProvider } from "../shared/resortFacts";
import { asNumber, asRecord, asString, type Fetcher } from "../util";

/**
 * How sure we are that a resort was put in the right place.
 * - verified: from the curated resort dataset.
 * - likely: a geocoder hit in the right country that looks like a mountain place.
 * - unverified: the best the geocoder had, but it looks wrong or ambiguous (e.g. a lowland namesake).
 */
export type LocationConfidence = "verified" | "likely" | "unverified";

export interface ResortLocation {
  readonly name: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly elevationM: number | null;
  readonly confidence: LocationConfidence;
  readonly source: "curated" | "geocoded";
}

/** Turns a booking site's free-text location ("La Plagne, La Plagne Tarentaise, France") into coordinates. */
export interface ResortLocator {
  locate(query: string): Promise<ResortLocation | null>;
}

/** Region (admin area) words that mean "mountains", normalised; a candidate in one of these is very likely a ski place. */
const MOUNTAIN_REGIONS: readonly string[] = [
  "savoie", "haute savoie", "isere", "hautes alpes", "alpes de haute provence", "alpes maritimes", "ariege", "pyrenees", "hautes pyrenees", "pyrenees orientales", "puy de dome", "cantal", "jura", "vosges", "drome", "ain",
  "tirol", "tyrol", "salzburg", "vorarlberg", "karnten", "carinthia", "steiermark", "styria", "oberosterreich", "upper austria", "niederosterreich",
  "valais", "wallis", "graubunden", "grisons", "bern", "vaud", "uri", "glarus", "schwyz", "obwalden", "nidwalden", "ticino", "fribourg",
  "trentino", "south tyrol", "alto adige", "trentino alto adige", "bolzano", "trento", "lombardy", "lombardia", "sondrio", "piedmont", "piemonte", "aosta valley", "valle d aosta", "veneto", "belluno", "friuli venezia giulia", "abruzzo",
  "bavaria", "baden wurttemberg", "blagoevgrad", "smolyan", "sofia", "parishes", "lleida", "huesca", "girona", "granada", "madrid", "navarra", "aragon", "catalonia", "catalunya",
];
const MOUNTAIN_REGION_SET = new Set(MOUNTAIN_REGIONS);

const LOWLAND_M = 400;
const MOUNTAIN_M = 800;

/** One row of Open-Meteo's geocoding response, reduced to what the scoring needs. */
export interface GeoCandidate {
  readonly name: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly elevation: number | null;
  readonly countryCode: string | null;
  /** Normalised admin-area names, most general first (e.g. ["auvergne rhone alpes", "savoie"]). */
  readonly areas: readonly string[];
}

export interface ScoredCandidate {
  readonly candidate: GeoCandidate;
  readonly score: number;
  readonly mountainous: boolean;
}

function segmentsOf(query: string): { primary: string; others: string[]; country: string | undefined } {
  const raw = query.split(/[,;|]/).map((part) => part.trim()).filter((part) => part.length > 0);
  const country = countryFromLocation(query);
  const named = raw.filter((part) => countryFromLocation(part) === undefined);
  const primary = (named[0] ?? raw[0] ?? query).replace(/(\s\d{3,4})+$/, "").trim();
  const seen = new Set([normaliseLocation(primary)]);
  const others = named.slice(1).map(normaliseLocation).filter((part) => part.length > 0 && !seen.has(part));
  return { primary, others, country };
}

/**
 * Chooses the likeliest ski resort among same-named places. A lowland namesake (La Plagne in
 * western France, say) can come back first; we prefer the right country, mountain regions and
 * altitude, and any other place name in the listing text ("La Plagne Tarentaise").
 */
export function rankCandidates(candidates: readonly GeoCandidate[], query: string): ScoredCandidate[] {
  const { primary, others, country } = segmentsOf(query);
  const wanted = normaliseLocation(primary);
  const scored = candidates
    .filter((c) => country === undefined || c.countryCode === null || c.countryCode === country)
    .map((candidate): ScoredCandidate => {
      const name = normaliseLocation(candidate.name);
      let score = name === wanted ? 30 : name.includes(wanted) || wanted.includes(name) ? 10 : 0;
      const mountainous = candidate.areas.some((area) => MOUNTAIN_REGION_SET.has(area));
      if (mountainous) score += 20;
      if (candidate.elevation !== null) {
        if (candidate.elevation >= MOUNTAIN_M) score += 25;
        else if (candidate.elevation >= 500) score += 10;
        else if (candidate.elevation < LOWLAND_M) score -= 25;
      }
      const haystack = ` ${[name, ...candidate.areas].join(" ")} `;
      for (const other of others) if (haystack.includes(` ${other} `) || ` ${other} `.includes(` ${name} `) === false && haystack.includes(other)) score += 15;
      return { candidate, score, mountainous };
    });
  return scored.sort((a, b) => b.score - a.score);
}

export function confidenceOf(best: ScoredCandidate): LocationConfidence {
  const { candidate, mountainous } = best;
  const high = candidate.elevation !== null && candidate.elevation >= MOUNTAIN_M;
  return mountainous || high ? "likely" : "unverified";
}

/** Open-Meteo's geocoder, asked for several results and filtered by country and plausibility. */
export class OpenMeteoGeocoder implements ResortLocator {
  constructor(private readonly fetcher: Fetcher, private readonly count = 10) {}

  async locate(query: string): Promise<ResortLocation | null> {
    const { primary, country } = segmentsOf(query);
    if (primary === "") return null;
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(primary)}&count=${this.count}&language=en`;
    const response = await this.fetcher(url);
    if (!response.ok) throw new Error(`Open-Meteo request failed (${response.status})`);
    const data = asRecord((await response.json()) as unknown);
    const rows = Array.isArray(data?.["results"]) ? (data["results"] as unknown[]) : [];
    const candidates = rows.map(toCandidate).filter((c): c is GeoCandidate => c !== null);
    const best = rankCandidates(candidates, query)[0];
    if (!best) return null;
    // Without a country in the text we can't tell namesakes apart, so never call that "verified".
    const confidence = country === undefined && confidenceOf(best) === "likely" && best.score < 45 ? "unverified" : confidenceOf(best);
    return {
      name: best.candidate.name,
      latitude: best.candidate.latitude,
      longitude: best.candidate.longitude,
      elevationM: best.candidate.elevation,
      confidence,
      source: "geocoded",
    };
  }
}

function toCandidate(row: unknown): GeoCandidate | null {
  const r = asRecord(row);
  const latitude = asNumber(r?.["latitude"]);
  const longitude = asNumber(r?.["longitude"]);
  const name = asString(r?.["name"]);
  if (!r || latitude === null || longitude === null || name === null) return null;
  const areas = ["admin1", "admin2", "admin3"].map((key) => asString(r[key])).filter((a): a is string => a !== null).map(normaliseLocation);
  return { name, latitude, longitude, elevation: asNumber(r["elevation"]), countryCode: asString(r["country_code"])?.toUpperCase() ?? null, areas };
}

/** The curated dataset first (checked coordinates and altitude), then the geocoder for resorts it doesn't know. */
export class CuratedFirstLocator implements ResortLocator {
  constructor(private readonly facts: ResortFactsProvider, private readonly fallback: ResortLocator) {}

  async locate(query: string): Promise<ResortLocation | null> {
    const known = this.facts.find(query);
    if (known) {
      return { name: known.name, latitude: known.latitude, longitude: known.longitude, elevationM: known.villageAltitudeM, confidence: "verified", source: "curated" };
    }
    return this.fallback.locate(query);
  }
}
