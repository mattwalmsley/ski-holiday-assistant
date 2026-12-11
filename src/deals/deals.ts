import type { StorageAreaLike } from "../settings/repository";
import type { AnalysisReport } from "../types";
import { asRecord, asString } from "../util";

/** One analysed listing, kept for the "best deals this session" panel. */
export interface Deal {
  readonly site: string;
  readonly pageUrl: string;
  readonly name: string;
  readonly location: string | null;
  readonly dates: string | null;
  readonly priceText: string | null;
  readonly price: number | null;
  readonly currency: string | null;
  readonly snowScore: number;
  readonly dealScore: number;
  readonly seenAt: string;
}

const KEY = "sessionDeals";
const MAX_STORED = 200;
const VALUE_FLOOR = 0.5;
const VALUE_CEIL = 1.5;

const median = (values: readonly number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[mid] ?? null) : (((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
};

/**
 * dealScore = snowScore x valueFactor, where valueFactor compares a listing's price with the
 * median price of the same results page (clamped to 0.5-1.5). Normalising within a page keeps
 * scores comparable across sites, packages and currencies without needing exchange rates.
 */
export function dealsFromReport(report: AnalysisReport, pageUrl: string, now: Date = new Date()): Deal[] {
  let site: string;
  try {
    site = new URL(pageUrl).host;
  } catch {
    return [];
  }
  const typical = median(report.listings.map((l) => l.price).filter((p): p is number => p !== null && p > 0));
  const deals: Deal[] = [];
  report.listings.forEach((listing, index) => {
    const verdict = report.verdicts.find((v) => v.index === index);
    if (!verdict) return;
    const factor =
      typical !== null && listing.price !== null && listing.price > 0
        ? Math.min(VALUE_CEIL, Math.max(VALUE_FLOOR, typical / listing.price))
        : 1;
    deals.push({
      site, pageUrl, name: listing.name, location: listing.location, dates: listing.dates,
      priceText: listing.priceText, price: listing.price, currency: listing.currency,
      snowScore: verdict.snowScore, dealScore: Math.round(verdict.snowScore * factor * 10) / 10,
      seenAt: now.toISOString(),
    });
  });
  return deals;
}

const identity = (d: Deal): string => [d.site, d.name, d.dates ?? "", d.priceText ?? ""].join("|");

export function topDeals(deals: readonly Deal[], count = 5): Deal[] {
  return [...deals]
    .sort((a, b) => b.dealScore - a.dealScore || b.snowScore - a.snowScore || (a.price ?? Infinity) - (b.price ?? Infinity))
    .slice(0, count);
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
      if (!r || !name || !site || !pageUrl || typeof r["snowScore"] !== "number" || typeof r["dealScore"] !== "number") continue;
      out.push(r as unknown as Deal);
    }
    return out;
  }

  /** Re-analysing a page replaces its earlier entries instead of duplicating them. */
  async record(deals: readonly Deal[]): Promise<void> {
    if (deals.length === 0) return;
    const incoming = new Set(deals.map(identity));
    const kept = (await this.all()).filter((d) => !incoming.has(identity(d)));
    const merged = [...deals, ...kept].sort((a, b) => b.dealScore - a.dealScore).slice(0, MAX_STORED);
    await this.area.set({ [KEY]: merged });
  }

  async clear(): Promise<void> {
    await this.area.remove(KEY);
  }
}
