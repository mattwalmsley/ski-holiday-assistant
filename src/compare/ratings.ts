import type { AnalysisReport, Listing } from "../types";
import { preferRating, reviewStars, type GuestRating } from "../reviews/guestRating";
import { INTEREST_CATEGORIES } from "./interests";
import { typicalPrice, valueFactor } from "./value";

/** Built-in ids are "snow" | "value" | "altitude" | "convenience" | "inclusions" | "reviews"; priorities add more (see interests.ts). */
export type CategoryId = string;

export interface CategoryDef {
  readonly id: CategoryId;
  /** Message keys for the category name and for where its rating comes from (shown in Settings). */
  readonly labelKey: string;
  readonly sourceKey: string;
}

export const CATEGORIES: readonly CategoryDef[] = [
  { id: "snow", labelKey: "catSnow", sourceKey: "srcSnow" },
  { id: "value", labelKey: "catValue", sourceKey: "srcValue" },
  { id: "altitude", labelKey: "catAltitude", sourceKey: "srcAltitude" },
  { id: "convenience", labelKey: "catConvenience", sourceKey: "srcConvenience" },
  { id: "inclusions", labelKey: "catInclusions", sourceKey: "srcInclusions" },
  { id: "reviews", labelKey: "catReviews", sourceKey: "srcReviews" },
];

/** Every category a listing can be rated on: the built-in ones, then the personal priorities. */
export const ALL_CATEGORIES: readonly CategoryDef[] = [
  ...CATEGORIES,
  ...INTEREST_CATEGORIES.map((c) => ({ id: c.id, labelKey: c.labelKey, sourceKey: "srcInterest" })),
];

/** 0 = hide the category and leave it out of the overall rating. */
export type Weights = Readonly<Record<CategoryId, number>>;

/** Priorities start Off, so a new user sees the five core ratings until they opt in. */
export const DEFAULT_WEIGHTS: Weights = {
  // Guest reviews count Low by default (Matt's call): they separate close deals but never outweigh snow or price.
  snow: 3, value: 2, altitude: 1, convenience: 1, inclusions: 1, reviews: 1,
  ...Object.fromEntries(INTEREST_CATEGORIES.map((c) => [c.id, 0])),
};
export const WEIGHT_LEVELS: ReadonlyArray<{ value: number; labelKey: string }> = [
  { value: 0, labelKey: "weightOff" }, { value: 1, labelKey: "weightLow" }, { value: 2, labelKey: "weightNormal" }, { value: 3, labelKey: "weightHigh" },
];

export type Ratings = Partial<Record<CategoryId, number>>;

/** Categories where the AI said it was guessing from little evidence. */
export function guessedCategories(report: AnalysisReport, index: number): ReadonlySet<CategoryId> {
  const interests = report.verdicts.find((v) => v.index === index)?.interests ?? {};
  return new Set(Object.entries(interests).filter(([, r]) => r.evidence === "guess").map(([id]) => id));
}

const clampStars = (n: number): number => Math.min(5, Math.max(1, Math.round(n)));

/** The AI's 1-10 snow score on the one 1-5 scale used everywhere (cards, Top 5, pins, exports). */
export const snowStars = (snowScore: number): number => clampStars(snowScore / 2);

/** Village elevation to stars; higher resorts hold snow better. */
export function altitudeStars(elevationM: number): number {
  return elevationM >= 2000 ? 5 : elevationM >= 1600 ? 4 : elevationM >= 1300 ? 3 : elevationM >= 1000 ? 2 : 1;
}

/** 1-5 star ratings for one listing; a category with no data is simply absent. */
export function ratingsFor(report: AnalysisReport, index: number): Ratings {
  const listing = report.listings[index];
  const verdict = report.verdicts.find((v) => v.index === index);
  if (!listing) return {};
  const out: Ratings = {};
  if (verdict) {
    out.snow = snowStars(verdict.snowScore);
    if (verdict.convenience !== undefined) out.convenience = clampStars(verdict.convenience);
    if (verdict.inclusions !== undefined) out.inclusions = clampStars(verdict.inclusions);
    for (const [id, rated] of Object.entries(verdict.interests ?? {})) out[id] = clampStars(rated.stars);
  }
  const typical = typicalPrice(report.listings.map((l) => l.price));
  if (listing.price !== null && typical !== null) out.value = clampStars(1 + (valueFactor(listing.price, typical) - 0.5) * 4);
  const climate = report.climate.find((c) => c.resort === listing.location);
  if (climate?.elevationM != null) out.altitude = altitudeStars(climate.elevationM);
  const guest = listingGuestRating(listing);
  if (guest) out.reviews = reviewStars(guest);
  return out;
}

/** Weighted average of the categories that are on and have data; null if none. */
export function overallRating(ratings: Ratings, weights: Weights): number | null {
  let total = 0;
  let weightSum = 0;
  for (const { id } of ALL_CATEGORIES) {
    const stars = ratings[id];
    const weight = weights[id];
    if (stars === undefined || weight <= 0) continue;
    total += stars * weight;
    weightSum += weight;
  }
  return weightSum === 0 ? null : Math.round((total / weightSum) * 10) / 10;
}

/**
 * The guest score a listing is rated on: the card's, unless the deal page's has a review count and the card's
 * doesn't. Deterministic: the AI's review summary never changes the stars.
 */
export const listingGuestRating = (listing: Listing): GuestRating | undefined => preferRating(listing.guestRating, listing.pageDetails?.guestRating);
