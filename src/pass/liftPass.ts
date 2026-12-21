import type { PriceTerms } from "../schema/priceTerms";
import { asNumber, asRecord, asString } from "../util";

/**
 * Whether a deal's price includes the ski (lift) pass, where that answer came from, and, when it doesn't,
 * an AI estimate of what the pass costs. Facts (the page said so, or the site always sells it that way) and
 * AI judgements are kept apart so the UI can show them differently. DOM-free.
 */
export type LiftPassStatus = "included" | "not-included" | "unknown";
/** "page" = the listing text says so; "site" = the site's standard package terms; "ai" = the user's AI judged it. */
export type LiftPassSource = "page" | "site" | "ai";

export interface LiftPassEstimate {
  /** Adult pass for `days` ski days, per person, in `currency`. Always an AI estimate, never scraped. */
  readonly perPerson: number;
  readonly currency: string;
  readonly days: number;
}

export interface LiftPassInfo {
  readonly status: LiftPassStatus;
  /** Null only for "unknown". */
  readonly source: LiftPassSource | null;
  /** Only when the pass is not included and the AI gave a plausible figure. */
  readonly estimate?: LiftPassEstimate;
}

/** What the AI said about one listing's pass, after parsing; any part may be missing. */
export interface AiLiftPass {
  readonly included: boolean | null;
  readonly perPerson: number | null;
  readonly days: number | null;
  readonly currency: string | null;
}

/** Bounds that drop nonsense estimates (a typo'd total, a price in cents) rather than show them. */
const MIN_PASS = 20;
const MAX_PASS = 2500;
const MAX_DAYS = 21;
/** Ski days when neither the AI nor the listing says: the usual 7-night week. */
export const DEFAULT_PASS_DAYS = 6;

/**
 * Package terms a site applies to every holiday it sells, as the user reported them. Only used when the
 * listing itself says nothing; page text always wins. Hosts match the site and its subdomains.
 */
const SITE_RULES: ReadonlyArray<{ readonly host: RegExp; readonly included: boolean }> = [
  // Sunweb ski packages always include the lift pass.
  { host: /(?:^|\.)sunweb\.[a-z.]+$/i, included: true },
  // Iglu Ski and Crystal Ski quote accommodation (+ flights); the pass is bought separately or as an add-on.
  { host: /(?:^|\.)igluski\.com$/i, included: false },
  { host: /(?:^|\.)crystalski\.[a-z.]+$/i, included: false },
];

export function siteLiftPassRule(host: string): boolean | null {
  return SITE_RULES.find((r) => r.host.test(host))?.included ?? null;
}

/** Fills an unknown lift-pass flag from the site's standard terms, marking it as such. */
export function withSiteLiftPass(terms: PriceTerms, host: string): PriceTerms {
  if (terms.liftPassIncluded !== null) return terms;
  const rule = siteLiftPassRule(host);
  return rule === null ? terms : { ...terms, liftPassIncluded: rule, liftPassSource: "site" };
}

/** Reads the verdict's "liftPass" object; returns null when the AI gave nothing usable. */
export function parseAiLiftPass(raw: unknown): AiLiftPass | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  const said = asString(obj["included"])?.toLowerCase() ?? null;
  const included = said === "yes" || obj["included"] === true ? true : said === "no" || obj["included"] === false ? false : null;
  const price = asNumber(obj["adultPassPrice"]);
  const days = asNumber(obj["passDays"]);
  const currency = asString(obj["currency"])?.trim().toUpperCase() ?? null;
  return {
    included,
    perPerson: price !== null && price >= MIN_PASS && price <= MAX_PASS ? Math.round(price) : null,
    days: days !== null && days >= 1 && days <= MAX_DAYS ? Math.round(days) : null,
    currency: currency !== null && /^[A-Z]{3}$/.test(currency) ? currency : null,
  };
}

/**
 * Combines the scraped terms with the AI's view. A fact from the page or the site rule always beats the AI;
 * the AI only decides when the facts are silent. The estimate is kept only for a pass that isn't included.
 */
export function resolveLiftPass(terms: PriceTerms | undefined, ai: AiLiftPass | null, listingCurrency: string | null = null): LiftPassInfo {
  const fact = terms?.liftPassIncluded ?? null;
  const status: LiftPassStatus = fact !== null
    ? (fact ? "included" : "not-included")
    : ai?.included === true ? "included" : ai?.included === false ? "not-included" : "unknown";
  const source: LiftPassSource | null = fact !== null ? (terms?.liftPassSource ?? "page") : status === "unknown" ? null : "ai";
  const currency = listingCurrency ?? terms?.currency ?? ai?.currency ?? null;
  const nights = terms?.nights ?? null;
  const days = ai?.days ?? (nights !== null && nights > 1 ? Math.min(MAX_DAYS, nights - 1) : DEFAULT_PASS_DAYS);
  const estimate = status === "not-included" && ai?.perPerson != null && currency !== null
    // The prompt asks for the listing's currency; an answer in another one can't be added to the price.
    && (ai.currency === null || ai.currency === currency)
    ? { perPerson: ai.perPerson, currency, days }
    : undefined;
  return { status, source, ...(estimate ? { estimate } : {}) };
}

export interface PriceWithPass {
  /** Per-person price with the pass; equals the plain price when the pass is already included. */
  readonly perPerson: number | null;
  /** Whole-party price with passes for everyone, when the party size is known. */
  readonly total: number | null;
  /** True when an AI estimate went into the figure. */
  readonly estimated: boolean;
}

/** The price with the ski pass on top, or null when it can't be worked out honestly. */
export function priceWithPass(terms: PriceTerms | undefined, info: LiftPassInfo): PriceWithPass | null {
  if (!terms || terms.perPerson === null) return null;
  if (info.status === "included") return { perPerson: terms.perPerson, total: terms.total, estimated: false };
  const est = info.estimate;
  if (info.status !== "not-included" || !est || (terms.currency !== null && terms.currency !== est.currency)) return null;
  const party = terms.partySize;
  return {
    perPerson: terms.perPerson + est.perPerson,
    total: terms.total !== null && party !== null ? terms.total + est.perPerson * party : null,
    estimated: true,
  };
}

/** The prompt lines that ask for the "liftPass" object in every verdict. */
export const LIFT_PASS_PROMPT: readonly string[] = [
  "Also add to EVERY verdict a \"liftPass\" object:",
  `{"included": "yes"|"no"|"unknown", "passDays": <ski days, usually nights minus 1>, "adultPassPrice": <number or null>, "currency": "<ISO 4217 code>"}`,
  "included: if priceTerms.liftPassIncluded is given, repeat it. Otherwise judge from the listing text and what you know of how",
  "this operator sells its packages; use \"unknown\" when you cannot tell. Do not guess \"yes\".",
  "adultPassPrice: only when included is \"no\" or \"unknown\": your estimate of the resort's public adult lift pass price for passDays",
  "days in that season, per person, in the listing's currency (priceTerms.currency). Use the pass for the ski area the resort is",
  "sold with. null if you have no idea.",
];
