import { overallRating, type Ratings, type Weights } from "./ratings";

/**
 * The one place that decides a deal's overall score, its rank and how the score is written.
 * The results list, Top 5, pinned deals, the comparison table, the map and the exports all use it,
 * so the same listing shows the same number and sits in the same order everywhere, and every view
 * follows the user's current priorities (scores are recomputed from the per-category ratings, never frozen).
 */

/** What every ranked thing (a listing on the page, a session deal, a pin) carries. */
export interface Rankable {
  /** 1-5 per category, for the categories that had data. */
  readonly ratings: Ratings;
  /** The AI's 1-10 snow score, when known (tie-break). */
  readonly snowScore: number | null;
  /** Listing price (tie-break: cheaper first). */
  readonly price: number | null;
}

/** Decimal places for an overall score, on screen and in exports. */
export const SCORE_DECIMALS = 1;

/** Weighted overall (1-5, one decimal) under the given priorities, or null when nothing rated is switched on. */
export const overallScore = (item: Pick<Rankable, "ratings">, weights: Weights): number | null => overallRating(item.ratings, weights);

/**
 * Rank order: higher overall first (as displayed, one decimal), then the better snow score, then the cheaper
 * price. Unscored items sink. Returns 0 on a full tie so a stable sort keeps the caller's original order.
 */
export function compareRank(a: Rankable, b: Rankable, weights: Weights): number {
  const sa = overallScore(a, weights) ?? -1;
  const sb = overallScore(b, weights) ?? -1;
  return sb - sa || (b.snowScore ?? -1) - (a.snowScore ?? -1) || (a.price ?? Infinity) - (b.price ?? Infinity);
}

/** A copy of `items` in rank order (stable). */
export function rankOrder<T extends Rankable>(items: readonly T[], weights: Weights): T[] {
  return [...items].sort((a, b) => compareRank(a, b, weights));
}

/** Language-neutral score text for exports and plain text, e.g. "3.8" or "4.0". The panel uses LocaleFormat.rating. */
export const scoreText = (score: number): string => score.toFixed(SCORE_DECIMALS);
