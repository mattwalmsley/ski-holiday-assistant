import type { StorageAreaLike } from "../settings/repository";
import type { AnalysisReport, Listing } from "../types";
import { listingGuestRating, ratingsFor, snowStars, type Ratings, type Weights } from "../compare/ratings";
import { parseGuestRating, type GuestRating } from "../reviews/guestRating";
import { rankOrder } from "../compare/rank";
import { asNumber, asRecord, asString } from "../util";

/** One analysed listing, kept for the "best deals this session" panel. */
export interface Deal {
  readonly site: string;
  /** The results page the deal was seen on. */
  readonly pageUrl: string;
  /** The deal's own page, when the card linked to one (see findDealUrl). */
  readonly dealUrl?: string;
  readonly name: string;
  readonly location: string | null;
  readonly dates: string | null;
  readonly priceText: string | null;
  readonly price: number | null;
  readonly currency: string | null;
  readonly snowScore: number;
  /**
   * 1-5 per category, exactly as the results card rated it. The Top 5 score and order come from these
   * and the user's current priorities (see compare/rank.ts), so they always match the results list.
   */
  readonly ratings: Readonly<Record<string, number>>;
  readonly seenAt: string;
  /** Where the resort is, when the weather lookup found it (for the map). */
  readonly imageUrl?: string;
  readonly latitude?: number;
  readonly longitude?: number;
  /** The resort's location could not be confirmed. */
  readonly locationUnverified?: boolean;
  /** The site's guest score, when the card or deal page showed one. */
  readonly guestRating?: GuestRating;
}

const KEY = "sessionDeals";
const MAX_STORED = 200;
/**
 * One deal per rated listing, carrying the same per-category ratings as its results card. Value is rated
 * against the median price of the same results page, which keeps scores comparable across sites,
 * packages and currencies without needing exchange rates.
 */
export function dealsFromReport(report: AnalysisReport, pageUrl: string, now: Date = new Date()): Deal[] {
  let site: string;
  try {
    site = new URL(pageUrl).host;
  } catch {
    return [];
  }
  const deals: Deal[] = [];
  report.listings.forEach((listing, index) => {
    const verdict = report.verdicts.find((v) => v.index === index);
    if (!verdict) return;
    const place = report.climate.find((c) => c.resort === listing.location);
    deals.push({
      ...(listing.imageUrl ? { imageUrl: listing.imageUrl } : {}),
      ...(listing.detailUrl ? { dealUrl: listing.detailUrl } : {}),
      ...guestRatingOf(listing),
      ...(place ? { latitude: place.latitude, longitude: place.longitude } : {}),
      ...(place?.locationConfidence === "unverified" ? { locationUnverified: true } : {}),
      site, pageUrl, name: listing.name, location: listing.location, dates: listing.dates,
      priceText: listing.priceText, price: listing.price, currency: listing.currency,
      snowScore: verdict.snowScore, ratings: numericRatings(ratingsFor(report, index)),
      seenAt: now.toISOString(),
    });
  });
  return deals;
}

const guestRatingOf = (listing: Listing): { guestRating?: GuestRating } => {
  const r = listingGuestRating(listing);
  return r ? { guestRating: r } : {};
};

const identity = (d: Deal): string => [d.site, d.name, d.dates ?? "", d.priceText ?? ""].join("|");

const numericRatings = (ratings: Ratings): Record<string, number> =>
  Object.fromEntries(Object.entries(ratings).filter((e): e is [string, number] => typeof e[1] === "number"));

/** The best `count` deals under the user's current priorities, ranked exactly like the results list. */
export function topDeals(deals: readonly Deal[], weights: Weights, count = 5): Deal[] {
  return rankOrder(deals, weights).slice(0, count);
}

/** Session-scoped store: chrome.storage.session lives in memory and is cleared when the browser closes. */
export class DealsStore {
  constructor(private readonly area: StorageAreaLike) {}

  async all(): Promise<Deal[]> {
    const raw = (await this.area.get(KEY))[KEY];
    if (!Array.isArray(raw)) return [];
    const out: Deal[] = [];
    for (const item of raw as unknown[]) {
      const r = asRecord(item);
      const name = asString(r?.["name"]), site = asString(r?.["site"]), pageUrl = asString(r?.["pageUrl"]);
      const snowScore = asNumber(r?.["snowScore"]);
      if (!r || !name || !site || !pageUrl || snowScore === null) continue;
      const ratings: Record<string, number> = {};
      for (const [key, value] of Object.entries(asRecord(r["ratings"]) ?? {})) {
        const n = asNumber(value);
        if (n !== null) ratings[key] = n;
      }
      // Deals saved by an older version carry no ratings: fall back to the snow rating they did have.
      if (Object.keys(ratings).length === 0) ratings["snow"] = snowStars(snowScore);
      const { guestRating: storedRating, ...rest } = r as unknown as Deal;
      const guestRating = parseGuestRating(storedRating);
      out.push({ ...rest, snowScore, ratings, ...(guestRating ? { guestRating } : {}) });
    }
    return out;
  }

  /** Re-analysing a page replaces its earlier entries instead of duplicating them. Past the cap, the oldest go. */
  async record(deals: readonly Deal[]): Promise<void> {
    if (deals.length === 0) return;
    const incoming = new Set(deals.map(identity));
    const kept = (await this.all()).filter((d) => !incoming.has(identity(d)));
    const merged = [...deals, ...kept].slice(0, MAX_STORED);
    await this.area.set({ [KEY]: merged });
  }

  async clear(): Promise<void> {
    await this.area.remove(KEY);
  }
}
