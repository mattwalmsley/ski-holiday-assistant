import { listingGuestRating, overallRating, ratingsFor, type Weights } from "../compare/ratings";
import { parseGuestRating, type GuestRating } from "../reviews/guestRating";
import { overallScore, scoreText } from "../compare/rank";
import type { Deal } from "../deals/deals";
import type { StorageAreaLike } from "../settings/repository";
import type { AnalysisReport } from "../types";
import { asNumber, asRecord, asString } from "../util";
import { priceWithPass, resolveLiftPass, type LiftPassInfo, type LiftPassSource, type LiftPassStatus } from "../pass/liftPass";

/** The most deals a user can pin; reaching it is reported, never silently evicting an older pin. */
export const MAX_PINNED = 10;
const KEY = "pinnedDeals";

/**
 * A listing the user pinned, saved as a snapshot so it can be viewed after leaving the page.
 * Prices and availability change, so the UI shows `pinnedAt` and tells the user to check the site.
 */
export interface PinnedDeal {
  /** Stable identity: the same listing pinned twice is one pin. */
  readonly id: string;
  readonly site: string;
  /** The results page the deal was pinned from. */
  readonly pageUrl: string;
  /** The deal's own page, when known; links open this rather than the results page. */
  readonly dealUrl?: string;
  readonly name: string;
  readonly location: string | null;
  readonly dates: string | null;
  readonly priceText: string | null;
  readonly price: number | null;
  readonly currency: string | null;
  /** Board basis as the listing showed it ("Half Board"), when known. */
  readonly board?: string;
  /** 1-5 stars per category at the time, for the categories that had data. */
  readonly ratings: Readonly<Record<string, number>>;
  /**
   * Weighted overall (1-5) at the time of pinning, or null. Kept as a snapshot only: every view recomputes
   * the score from `ratings` with the current priorities (compare/rank.ts) so it matches the results list.
   */
  readonly overall: number | null;
  /** 1-10 snow score at the time of pinning, when known. */
  readonly snowScore: number | null;
  readonly imageUrl?: string;
  readonly latitude?: number;
  readonly longitude?: number;
  readonly locationUnverified?: boolean;
  /** Whether the price included the ski pass, and the AI's pass estimate if not, at the time of pinning. */
  readonly liftPass?: LiftPassInfo;
  /** Per-person price with the ski pass (the plain price when it was included); absent when unknown. */
  readonly withPassPerPerson?: number;
  /** withPassPerPerson contains an AI estimate. */
  readonly withPassEstimated?: boolean;
  /** The site's guest score at the time of pinning, when there was one. */
  readonly guestRating?: GuestRating;
  /** ISO timestamp. */
  readonly pinnedAt: string;
}

/** The pin's overall score under the current priorities, from its saved ratings (the same number its results card shows). */
export const pinnedScore = (p: PinnedDeal, weights: Weights): number | null => overallScore(p, weights);

/** "3.8/5" style score for text exports, written like the panel shows it (one decimal). */
export function overallLabel(p: PinnedDeal, weights: Weights): string | null {
  const score = pinnedScore(p, weights);
  return score === null ? null : `${scoreText(score)}/5`;
}

export const pinnedId = (site: string, name: string, dates: string | null, priceText: string | null): string =>
  [site, name, dates ?? "", priceText ?? ""].join("|").replace(/[^\w|]+/g, "_");

/** Snapshot of listing `index` of the report on screen. */
export function pinFromListing(report: AnalysisReport, index: number, pageUrl: string, weights: Weights, now: Date = new Date()): PinnedDeal | null {
  const listing = report.listings[index];
  if (!listing) return null;
  let site: string;
  try {
    site = new URL(pageUrl).host;
  } catch {
    return null;
  }
  const ratings = ratingsFor(report, index);
  const place = report.climate.find((c) => c.resort === listing.location);
  const verdict = report.verdicts.find((v) => v.index === index);
  const liftPass = verdict?.liftPass ?? resolveLiftPass(listing.terms, null, listing.currency);
  const withPass = priceWithPass(listing.terms, liftPass);
  const guest = listingGuestRating(listing);
  return {
    id: pinnedId(site, listing.name, listing.dates, listing.priceText),
    site, pageUrl, name: listing.name, location: listing.location, dates: listing.dates,
    priceText: listing.priceText, price: listing.price, currency: listing.currency,
    ...(listing.board ? { board: listing.board } : {}),
    ...(listing.detailUrl ? { dealUrl: listing.detailUrl } : {}),
    ratings: Object.fromEntries(Object.entries(ratings).filter((e): e is [string, number] => typeof e[1] === "number")),
    overall: overallRating(ratings, weights),
    snowScore: verdict?.snowScore ?? null,
    ...(listing.imageUrl ? { imageUrl: listing.imageUrl } : {}),
    ...(place ? { latitude: place.latitude, longitude: place.longitude } : {}),
    ...(place?.locationConfidence === "unverified" ? { locationUnverified: true } : {}),
    liftPass,
    ...(withPass?.perPerson != null ? { withPassPerPerson: withPass.perPerson, withPassEstimated: withPass.estimated } : {}),
    ...(guest ? { guestRating: guest } : {}),
    pinnedAt: now.toISOString(),
  };
}

/** Snapshot of a Top 5 entry, with the same per-category ratings as its results card. */
export function pinFromDeal(deal: Deal, weights: Weights, now: Date = new Date()): PinnedDeal {
  return {
    id: pinnedId(deal.site, deal.name, deal.dates, deal.priceText),
    site: deal.site, pageUrl: deal.pageUrl, ...(deal.dealUrl ? { dealUrl: deal.dealUrl } : {}), name: deal.name, location: deal.location, dates: deal.dates,
    priceText: deal.priceText, price: deal.price, currency: deal.currency,
    ratings: { ...deal.ratings },
    overall: overallRating(deal.ratings, weights),
    snowScore: deal.snowScore,
    ...(deal.imageUrl ? { imageUrl: deal.imageUrl } : {}),
    ...(deal.latitude !== undefined && deal.longitude !== undefined ? { latitude: deal.latitude, longitude: deal.longitude } : {}),
    ...(deal.locationUnverified ? { locationUnverified: true } : {}),
    ...(deal.guestRating ? { guestRating: deal.guestRating } : {}),
    pinnedAt: now.toISOString(),
  };
}

export type PinResult = "added" | "exists" | "full";

/**
 * Pinned deals persist in chrome.storage.local (this device only; never synced and never sent to the AI),
 * separate from the in-memory session Top 5.
 */
export class PinnedStore {
  constructor(private readonly area: StorageAreaLike) {}

  async all(): Promise<PinnedDeal[]> {
    const raw = (await this.area.get(KEY))[KEY];
    return Array.isArray(raw) ? (raw as unknown[]).map(parsePinned).filter((p): p is PinnedDeal => p !== null).slice(0, MAX_PINNED) : [];
  }

  async has(id: string): Promise<boolean> {
    return (await this.all()).some((p) => p.id === id);
  }

  /** Newest first. Never drops an existing pin to make room. */
  async add(deal: PinnedDeal): Promise<PinResult> {
    const current = await this.all();
    if (current.some((p) => p.id === deal.id)) return "exists";
    if (current.length >= MAX_PINNED) return "full";
    await this.area.set({ [KEY]: [deal, ...current] });
    return "added";
  }

  async remove(id: string): Promise<void> {
    await this.area.set({ [KEY]: (await this.all()).filter((p) => p.id !== id) });
  }

  async clear(): Promise<void> {
    await this.area.remove(KEY);
  }
}

function parsePinned(item: unknown): PinnedDeal | null {
  const r = asRecord(item);
  const id = asString(r?.["id"]), name = asString(r?.["name"]), site = asString(r?.["site"]);
  const pageUrl = asString(r?.["pageUrl"]), pinnedAt = asString(r?.["pinnedAt"]);
  if (!r || !id || !name || !site || !pageUrl || !pinnedAt) return null;
  const ratings: Record<string, number> = {};
  for (const [key, value] of Object.entries(asRecord(r["ratings"]) ?? {})) {
    const n = asNumber(value);
    if (n !== null) ratings[key] = n;
  }
  const latitude = asNumber(r["latitude"]), longitude = asNumber(r["longitude"]);
  const image = asString(r["imageUrl"]);
  const board = asString(r["board"]);
  const dealUrl = httpUrl(asString(r["dealUrl"]));
  const guestRating = parseGuestRating(r["guestRating"]);
  return {
    ...(guestRating ? { guestRating } : {}),
    ...(board ? { board } : {}),
    ...(dealUrl ? { dealUrl } : {}),
    id, site, pageUrl, name, pinnedAt, ratings,
    location: asString(r["location"]), dates: asString(r["dates"]), priceText: asString(r["priceText"]),
    price: asNumber(r["price"]), currency: asString(r["currency"]),
    overall: asNumber(r["overall"]), snowScore: asNumber(r["snowScore"]),
    ...(image ? { imageUrl: image } : {}),
    ...(latitude !== null && longitude !== null ? { latitude, longitude } : {}),
    ...(r["locationUnverified"] === true ? { locationUnverified: true } : {}),
    ...parsePinnedPass(r),
  };
}

/** Stored pins are untrusted: a deal link is kept only when it is a plain http(s) URL. */
function httpUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

const STATUSES: readonly LiftPassStatus[] = ["included", "not-included", "unknown"];
const SOURCES: readonly LiftPassSource[] = ["page", "site", "ai"];

/** Stored pins are untrusted JSON (and older pins have none of this): keep only well-formed pass data. */
function parsePinnedPass(r: Readonly<Record<string, unknown>>): Pick<PinnedDeal, "liftPass" | "withPassPerPerson" | "withPassEstimated"> {
  const pass = asRecord(r["liftPass"]);
  const status = STATUSES.find((s) => s === pass?.["status"]);
  if (!pass || !status) return {};
  const source = SOURCES.find((s) => s === pass["source"]) ?? null;
  const est = asRecord(pass["estimate"]);
  const perPerson = asNumber(est?.["perPerson"]), days = asNumber(est?.["days"]), currency = asString(est?.["currency"]);
  const estimate = perPerson !== null && days !== null && currency ? { perPerson, days, currency } : undefined;
  const withPass = asNumber(r["withPassPerPerson"]);
  return {
    liftPass: { status, source, ...(estimate ? { estimate } : {}) },
    ...(withPass !== null ? { withPassPerPerson: withPass, withPassEstimated: r["withPassEstimated"] === true } : {}),
  };
}
