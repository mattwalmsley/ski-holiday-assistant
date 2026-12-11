/**
 * What the user searched for, read from the results page URL (no DOM, no network, safe in the service worker).
 *
 * Booking sites usually encode the search in the query string. Sunweb, for example, uses
 *   DepartureDate[]=2027-03-01&Duration[]=8&Participants[0][]=1990-01-01&Participants[0][]=1992-05-05&limit=10&offset=0
 * Parsing it lets the analysis use the month the user actually chose instead of guessing it from card text.
 *
 * Only counts and dates of travel leave this module: participant birthdates are used to tell adults from
 * children and are then dropped, so they never reach a prompt or a debug report.
 */
export interface SearchContext {
  /** Earliest departure date in the search, ISO yyyy-mm-dd. */
  readonly departureFrom: string | null;
  /** Latest departure date when the search is a range or a list of dates. */
  readonly departureTo: string | null;
  /** Travel month (1-12) of the earliest departure. */
  readonly month: number | null;
  /** Length of stay in nights, if the URL says. */
  readonly nights: number | null;
  readonly adults: number | null;
  readonly children: number | null;
  /** Results paging, when the site pages with limit/offset or a page number. */
  readonly paging: Paging | null;
  /** Normalised names of the parameters that were understood (for the debug report). */
  readonly recognised: readonly string[];
}

export type Paging =
  | { readonly kind: "offset"; readonly limit: number; readonly offset: number; readonly offsetKey: string }
  | { readonly kind: "page"; readonly page: number; readonly pageKey: string };

export const EMPTY_SEARCH_CONTEXT: SearchContext = {
  departureFrom: null, departureTo: null, month: null, nights: null, adults: null, children: null, paging: null, recognised: [],
};

const DATE_KEYS: ReadonlySet<string> = new Set([
  "departuredate", "departuredates", "departure", "departuredatefrom", "departuredateto", "depdate", "date", "dates",
  "startdate", "datefrom", "dateto", "fromdate", "todate", "checkin", "checkindate", "arrivaldate", "outbounddate",
]);
const NIGHT_KEYS: ReadonlySet<string> = new Set(["nights", "numnights", "numberofnights", "nightcount", "stay"]);
const DAY_KEYS: ReadonlySet<string> = new Set(["days", "numdays"]);
const DURATION_KEYS: ReadonlySet<string> = new Set(["duration", "durations", "length", "lengthofstay"]);
const ADULT_KEYS: ReadonlySet<string> = new Set(["adults", "adult", "numadults", "adultcount", "pax"]);
const CHILD_KEYS: ReadonlySet<string> = new Set(["children", "child", "kids", "numchildren", "childcount"]);
const CHILD_AGE_KEYS: ReadonlySet<string> = new Set(["childages", "childrenages", "ages"]);
const PARTICIPANT_KEYS: ReadonlySet<string> = new Set(["participants", "participant", "travellers", "travelers", "passengers", "guests"]);
const PAGE_KEYS: ReadonlySet<string> = new Set(["page", "pagenumber", "pageno", "p"]);
const ADULT_AGE = 18;

/** `Participants[0][]` -> { base: "participants", index: "0" }; `DepartureDate[]` -> { base: "departuredate" }. */
function splitKey(raw: string): { base: string; index: string | null } {
  const bracket = raw.indexOf("[");
  const head = bracket === -1 ? raw : raw.slice(0, bracket);
  const index = bracket === -1 ? null : (/^\[([^\]]*)\]/.exec(raw.slice(bracket))?.[1] ?? null);
  return { base: head.toLowerCase().replace(/[^a-z0-9]/g, ""), index: index === "" ? null : index };
}

/** yyyy-mm-dd, dd-mm-yyyy or dd/mm/yyyy (European order; booking sites here are UK/EU) -> ISO date. */
export function parseDate(value: string): string | null {
  const v = value.trim();
  let y: number, m: number, d: number;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|T)/.exec(v);
  if (match) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else if ((match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(v))) {
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else {
    return null;
  }
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1900 || y > 2200) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1) return null; // 31 Feb etc.
  return date.toISOString().slice(0, 10);
}

function positiveInt(value: string, max: number): number | null {
  if (!/^\d{1,4}$/.test(value.trim())) return null;
  const n = Number(value);
  return n > 0 && n <= max ? n : null;
}

function ageOn(birth: string, on: string): number {
  const [by, bm, bd] = birth.split("-").map(Number) as [number, number, number];
  const [ty, tm, td] = on.split("-").map(Number) as [number, number, number];
  return ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0);
}

/**
 * A "duration" with no unit: package sites count Saturday-to-Saturday stays as 8, 15 or 22 days, and
 * accommodation-only sites as 7 or 14 nights. A value one more than a multiple of 7 is taken as days.
 */
function nightsFromDuration(n: number): number {
  return n > 1 && n % 7 === 1 ? n - 1 : n;
}

export class SearchContextParser {
  parse(url: string): SearchContext {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return EMPTY_SEARCH_CONTEXT;
    }
    const dates: string[] = [];
    const birthdates: string[] = [];
    const participantAges: number[] = [];
    let participantOther = 0;
    let nights: number | null = null;
    let adults: number | null = null;
    let children: number | null = null;
    let childAges = 0;
    let limit: number | null = null;
    let offset: { value: number; key: string } | null = null;
    let page: { value: number; key: string } | null = null;
    const recognised = new Set<string>();

    for (const [rawKey, rawValue] of parsed.searchParams) {
      const { base } = splitKey(rawKey);
      const value = rawValue.trim();
      if (DATE_KEYS.has(base)) {
        for (const part of value.split(/[,;|]/)) {
          const iso = parseDate(part);
          if (iso) {
            dates.push(iso);
            recognised.add(base);
          }
        }
      } else if (NIGHT_KEYS.has(base) || DAY_KEYS.has(base) || DURATION_KEYS.has(base)) {
        const n = positiveInt(value, 60);
        if (n === null || nights !== null) continue;
        nights = NIGHT_KEYS.has(base) ? n : DAY_KEYS.has(base) ? Math.max(1, n - 1) : nightsFromDuration(n);
        recognised.add(base);
      } else if (ADULT_KEYS.has(base)) {
        const n = positiveInt(value, 40);
        if (n !== null) {
          adults = n;
          recognised.add(base);
        }
      } else if (CHILD_KEYS.has(base)) {
        const n = /^\d{1,2}$/.test(value) ? Number(value) : null;
        if (n !== null) {
          children = n;
          recognised.add(base);
        }
      } else if (CHILD_AGE_KEYS.has(base)) {
        const ages = value.split(/[,;|]/).filter((a) => /^\d{1,2}$/.test(a.trim()));
        childAges += ages.length > 0 ? ages.length : /^\d{1,2}$/.test(value) ? 1 : 0;
        if (ages.length > 0) recognised.add(base);
      } else if (PARTICIPANT_KEYS.has(base)) {
        // One value per person: a birthdate (Sunweb), an age, or something opaque we can only count.
        const birth = parseDate(value);
        if (birth) birthdates.push(birth);
        else if (/^\d{1,3}$/.test(value)) participantAges.push(Number(value));
        else if (value !== "") participantOther++;
        recognised.add(base);
      } else if (base === "limit" || base === "pagesize" || base === "perpage") {
        limit = positiveInt(value, 500);
        if (limit !== null) recognised.add(base);
      } else if (base === "offset" || base === "start" || base === "skip") {
        offset = { value: value === "" ? 0 : (/^\d{1,6}$/.test(value) ? Number(value) : 0), key: rawKey };
        recognised.add(base);
      } else if (PAGE_KEYS.has(base)) {
        const n = positiveInt(value, 10000);
        if (n !== null) {
          page = { value: n, key: rawKey };
          recognised.add(base);
        }
      }
    }

    const sorted = [...new Set(dates)].sort();
    const departureFrom = sorted[0] ?? null;
    const departureTo = sorted.length > 1 ? (sorted[sorted.length - 1] ?? null) : null;

    if (birthdates.length + participantAges.length + participantOther > 0) {
      const on = departureFrom ?? new Date().toISOString().slice(0, 10);
      const ages = [...birthdates.map((b) => ageOn(b, on)), ...participantAges];
      const kids = ages.filter((a) => a < ADULT_AGE).length;
      adults ??= ages.length - kids + participantOther;
      children ??= kids;
    }
    if (children === null && childAges > 0) children = childAges;

    const paging: Paging | null =
      limit !== null && offset !== null
        ? { kind: "offset", limit, offset: offset.value, offsetKey: offset.key }
        : page !== null
          ? { kind: "page", page: page.value, pageKey: page.key }
          : null;

    return {
      departureFrom,
      departureTo,
      month: departureFrom ? Number(departureFrom.slice(5, 7)) : null,
      nights,
      adults: adults !== null && adults > 0 ? adults : null,
      children,
      paging,
      recognised: [...recognised].sort(),
    };
  }

  /** The URL of the next results page, or null when the URL has no paging the extension understands. */
  nextPageUrl(url: string, context: SearchContext = this.parse(url)): string | null {
    const paging = context.paging;
    if (!paging) return null;
    let next: URL;
    try {
      next = new URL(url);
    } catch {
      return null;
    }
    if (paging.kind === "offset") next.searchParams.set(paging.offsetKey, String(paging.offset + paging.limit));
    else next.searchParams.set(paging.pageKey, String(paging.page + 1));
    return next.href;
  }
}

/** Party size the price was quoted for, when the search says (adults + children). */
export function partySize(context: SearchContext): number | null {
  if (context.adults === null) return null;
  return context.adults + (context.children ?? 0);
}
