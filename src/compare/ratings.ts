import type { AnalysisReport } from "../types";
import { typicalPrice, valueFactor } from "./value";

export type CategoryId = "snow" | "value" | "altitude" | "convenience" | "inclusions";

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
];

/** 0 = hide the category and leave it out of the overall rating. */
export type Weights = Readonly<Record<CategoryId, number>>;

export const DEFAULT_WEIGHTS: Weights = { snow: 3, value: 2, altitude: 1, convenience: 1, inclusions: 1 };
export const WEIGHT_LEVELS: ReadonlyArray<{ value: number; labelKey: string }> = [
  { value: 0, labelKey: "weightOff" }, { value: 1, labelKey: "weightLow" }, { value: 2, labelKey: "weightNormal" }, { value: 3, labelKey: "weightHigh" },
];

export type Ratings = Partial<Record<CategoryId, number>>;

const clampStars = (n: number): number => Math.min(5, Math.max(1, Math.round(n)));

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
    out.snow = clampStars(verdict.snowScore / 2);
    if (verdict.convenience !== undefined) out.convenience = clampStars(verdict.convenience);
    if (verdict.inclusions !== undefined) out.inclusions = clampStars(verdict.inclusions);
  }
  const typical = typicalPrice(report.listings.map((l) => l.price));
  if (listing.price !== null && typical !== null) out.value = clampStars(1 + (valueFactor(listing.price, typical) - 0.5) * 4);
  const climate = report.climate.find((c) => c.resort === listing.location);
  if (climate?.elevationM != null) out.altitude = altitudeStars(climate.elevationM);
  return out;
}

/** Weighted average of the categories that are on and have data; null if none. */
export function overallRating(ratings: Ratings, weights: Weights): number | null {
  let total = 0;
  let weightSum = 0;
  for (const { id } of CATEGORIES) {
    const stars = ratings[id];
    const weight = weights[id];
    if (stars === undefined || weight <= 0) continue;
    total += stars * weight;
    weightSum += weight;
  }
  return weightSum === 0 ? null : Math.round((total / weightSum) * 10) / 10;
}
