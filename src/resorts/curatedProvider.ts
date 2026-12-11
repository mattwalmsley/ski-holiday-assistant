import type { ResortFacts, ResortFactsProvider } from "../shared/resortFacts";
import { asNumber, asRecord, asString } from "../util";

/** A linked ski area as stored in resorts.json: the lift-served range every member resort shares. */
interface AreaEntry {
  readonly name: string | null;
  readonly baseAltitudeM: number | null;
  readonly topAltitudeM: number | null;
  readonly glacier: boolean;
  readonly source: string;
}

interface IndexedResort {
  readonly facts: ResortFacts;
  readonly keys: readonly string[];
}

const COUNTRY_WORDS: Readonly<Record<string, string>> = {
  france: "FR",
  austria: "AT",
  osterreich: "AT",
  oesterreich: "AT",
  switzerland: "CH",
  schweiz: "CH",
  suisse: "CH",
  svizzera: "CH",
  italy: "IT",
  italia: "IT",
  andorra: "AD",
  bulgaria: "BG",
  spain: "ES",
  espana: "ES",
};

const TOKEN_REPLACEMENTS: Readonly<Record<string, string>> = { st: "saint", ste: "sainte", sankt: "saint" };

/** Names too generic to be trusted when found inside a longer string (exact segment matches still work). */
const NO_SUBSTRING_MATCH: ReadonlySet<string> = new Set(["going", "villeneuve", "montana", "stern", "la villa", "san martino", "gastein", "kirchberg", "stubai", "montafon", "saanen"]);
const MIN_SUBSTRING_KEY_LENGTH = 4;

/** The country named in a location ("…, France" -> "FR"), if any segment is a country word. */
export function countryFromLocation(text: string): string | undefined {
  return text
    .split(/[,;|/]|\s[-–]\s/)
    .map(normaliseLocation)
    .map((segment) => COUNTRY_WORDS[segment])
    .find((code) => code !== undefined);
}

/** Accent-, case- and punctuation-insensitive form used for every comparison: "St. Jean d'Arves" -> "saint jean d arves". */
export function normaliseLocation(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/(\d)([a-z])/g, "$1 $2")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((token) => token.length > 0)
    .map((token) => TOKEN_REPLACEMENTS[token] ?? token)
    .join(" ");
}

/**
 * Looks resorts up in the curated dataset. Matching order, most to least specific:
 * 1. each comma-separated part of the location, left to right, as an exact name/alias;
 * 2. the same part with a trailing altitude number removed ("La Rosière 1850");
 * 3. the longest known name appearing as whole words anywhere in the text.
 * A country word in the text ("France") restricts candidates to that country.
 */
export class CuratedResortFactsProvider implements ResortFactsProvider {
  private readonly byKey = new Map<string, ResortFacts[]>();
  private readonly substringKeys: readonly string[];

  constructor(resorts: readonly IndexedResort[]) {
    for (const resort of resorts) {
      for (const key of resort.keys) {
        const list = this.byKey.get(key) ?? [];
        if (!list.includes(resort.facts)) list.push(resort.facts);
        this.byKey.set(key, list);
      }
    }
    this.substringKeys = [...this.byKey.keys()]
      .filter((key) => key.length >= MIN_SUBSTRING_KEY_LENGTH && !NO_SUBSTRING_MATCH.has(key))
      .sort((a, b) => b.length - a.length);
  }

  /** Build from the raw resorts.json shape; throws if the dataset is malformed. */
  static fromDataset(raw: unknown): CuratedResortFactsProvider {
    return new CuratedResortFactsProvider(parseResortDataset(raw));
  }

  get size(): number {
    return new Set([...this.byKey.values()].flat()).size;
  }

  find(locationText: string): ResortFacts | undefined {
    const segments = locationText
      .split(/[,;|/]|\s[-–]\s/)
      .map(normaliseLocation)
      .filter((segment) => segment.length > 0);
    const country = segments.map((segment) => COUNTRY_WORDS[segment]).find((code) => code !== undefined);
    const resortSegments = segments.filter((segment) => COUNTRY_WORDS[segment] === undefined);

    for (const segment of resortSegments) {
      const hit = this.lookup(segment, country) ?? this.lookup(stripTrailingNumber(segment), country);
      if (hit) return hit;
    }
    const whole = ` ${resortSegments.join(" ")} `;
    for (const key of this.substringKeys) {
      if (whole.includes(` ${key} `)) {
        const hit = this.lookup(key, country);
        if (hit) return hit;
      }
    }
    return undefined;
  }

  private lookup(key: string, country: string | undefined): ResortFacts | undefined {
    if (key.length === 0) return undefined;
    const candidates = this.byKey.get(key) ?? [];
    return country ? candidates.find((facts) => facts.country === country) : candidates[0];
  }
}

function stripTrailingNumber(segment: string): string {
  return segment.replace(/(\s\d+)+$/, "");
}

function fail(message: string): never {
  throw new Error(`resorts.json: ${message}`);
}

function nullableNumber(record: Record<string, unknown>, key: string, where: string): number | null {
  const value = record[key];
  if (value === null) return null;
  return asNumber(value) ?? fail(`${where}.${key} must be a number or null`);
}

function requiredString(record: Record<string, unknown>, key: string, where: string): string {
  return asString(record[key]) ?? fail(`${where}.${key} must be a string`);
}

function parseArea(raw: unknown, where: string): AreaEntry {
  const record = asRecord(raw) ?? fail(`${where} must be an object`);
  const name = record["name"] === null ? null : requiredString(record, "name", where);
  const glacier = record["glacier"];
  if (typeof glacier !== "boolean") fail(`${where}.glacier must be a boolean`);
  return {
    name,
    baseAltitudeM: nullableNumber(record, "baseAltitudeM", where),
    topAltitudeM: nullableNumber(record, "topAltitudeM", where),
    glacier,
    source: requiredString(record, "source", where),
  };
}

/** Validate resorts.json and join each resort with its ski area into the public ResortFacts shape. */
export function parseResortDataset(raw: unknown): IndexedResort[] {
  const root = asRecord(raw) ?? fail("root must be an object");
  const areasRaw = asRecord(root["areas"]) ?? fail("areas must be an object");
  const areas = new Map<string, AreaEntry>();
  for (const [key, value] of Object.entries(areasRaw)) areas.set(key, parseArea(value, `areas.${key}`));

  const resortsRaw = root["resorts"];
  if (!Array.isArray(resortsRaw)) fail("resorts must be an array");
  const seen = new Set<string>();
  return resortsRaw.map((entry: unknown, index): IndexedResort => {
    const where = `resorts[${index}]`;
    const record = asRecord(entry) ?? fail(`${where} must be an object`);
    const id = requiredString(record, "id", where);
    if (seen.has(id)) fail(`duplicate id ${id}`);
    seen.add(id);
    const name = requiredString(record, "name", where);
    const aliasesRaw = record["aliases"];
    if (!Array.isArray(aliasesRaw)) fail(`${where}.aliases must be an array`);
    const aliases = aliasesRaw.map((alias: unknown) => asString(alias) ?? fail(`${where}.aliases must hold strings`));
    const areaKey = requiredString(record, "area", where);
    const area = areas.get(areaKey) ?? fail(`${where} names unknown area ${areaKey}`);
    const latitude = asNumber(record["latitude"]) ?? fail(`${where}.latitude must be a number`);
    const longitude = asNumber(record["longitude"]) ?? fail(`${where}.longitude must be a number`);
    const country = requiredString(record, "country", where);
    if (!/^[A-Z]{2}$/.test(country)) fail(`${where}.country must be an ISO alpha-2 code`);

    const { baseAltitudeM, topAltitudeM } = area;
    const facts: ResortFacts = {
      id,
      name,
      country,
      skiArea: area.name,
      latitude,
      longitude,
      villageAltitudeM: nullableNumber(record, "villageAltitudeM", where),
      baseAltitudeM,
      topAltitudeM,
      verticalDropM: baseAltitudeM !== null && topAltitudeM !== null ? topAltitudeM - baseAltitudeM : null,
      glacier: area.glacier,
      snowmakingPercent: nullableNumber(record, "snowmakingPercent", where),
      source: `${area.source}; ${requiredString(record, "source", where)}`,
    };
    const keys = [...new Set([name, id.replace(/-/g, " "), ...aliases].map(normaliseLocation).filter((key) => key.length > 0))];
    return { facts, keys };
  });
}
