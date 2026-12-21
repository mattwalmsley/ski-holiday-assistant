import { asNumber, asRecord, asString } from "../util";

/**
 * A guest (customer) review score as the booking site shows it, e.g. Sunweb "7/10", Crystal Ski's
 * TripAdvisor "4.0" with "184 Reviews". Not the hotel's official star category. DOM-free.
 */
export interface GuestRating {
  /** The score in the site's own scale, e.g. 7.5 on a scale of 10. */
  readonly value: number;
  readonly scale: 5 | 10 | 100;
  /** Number of reviews behind the score, when the site says. */
  readonly count?: number;
  /** Where it was read: the results card, or the deal's own page (structured data or the reviews section). */
  readonly from: "card" | "deal-page";
  /**
   * The review service behind the score, when the booking site shows one (e.g. Crystal Ski's TripAdvisor bubbles).
   * Read from the booking site's own page: the review service itself is never contacted.
   */
  readonly provider?: ReviewProvider;
}

export const REVIEW_PROVIDERS = ["tripadvisor", "trustpilot", "feefo"] as const;
export type ReviewProvider = (typeof REVIEW_PROVIDERS)[number];

/** The review service named in a class, label, alt text or image URL, if any. */
export function providerIn(text: string): ReviewProvider | undefined {
  if (/trip-?advisor|tripadvisor|\bta[_-]?rating|\bta_\d/i.test(text)) return "tripadvisor";
  if (/trustpilot/i.test(text)) return "trustpilot";
  if (/feefo/i.test(text)) return "feefo";
  return undefined;
}

const SCALES = [5, 10, 100] as const;
const asScale = (n: number | null): GuestRating["scale"] | null => (SCALES as readonly number[]).includes(n ?? -1) ? (n as GuestRating["scale"]) : null;

/** "8,4" -> 8.4; "1,234" / "1.234" (thousands) -> 1234 when `integer`. */
export function parseNumber(text: string, integer = false): number | null {
  const t = text.trim();
  if (integer) {
    const n = Number.parseInt(t.replace(/[\s,.'’]/g, ""), 10);
    return Number.isFinite(n) ? n : null;
  }
  const n = Number.parseFloat(t.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/** Words for "reviews" in the store's languages, for counts like "184 Reviews" or "1.234 Bewertungen". */
export const REVIEW_WORDS = "reviews?|ratings?|bewertungen|beoordelingen|reviews|avis|recensioni|opiniones|reseñas|opinions|valoraciones|valutazioni|ressenyes";
const COUNT = new RegExp(`(\\d[\\d,.'’ ]{0,8})\\s*(?:${REVIEW_WORDS})\\b`, "i");
const COUNT_AFTER = new RegExp(`(?:${REVIEW_WORDS})\\s*[:(]\\s*(\\d[\\d,.'’ ]{0,8})`, "i");
/** "7.5/10", "4 / 5", "8,2 out of 10", "4.0 von 5", "8 sur 10", "4 de 5", "4 su 5". */
const SCALED = /(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:\/|out of|von|sur|de|su|uit|op)\s*(5|10|100)\b/i;
/** Text about the official star category, which is not a guest rating ("Star review 3 out of 5", "4-star hotel"). */
const STAR_CATEGORY = /\bstars?\b|sterne?\b|étoiles?|estrellas?|stelle\b|estrelles/i;

/** Review count in a piece of text ("184 Reviews", "(1,234 reviews)", "Bewertungen: 52"), or null. */
export function parseReviewCount(text: string): number | null {
  const m = COUNT.exec(text) ?? COUNT_AFTER.exec(text);
  const n = m?.[1] ? parseNumber(m[1], true) : null;
  return n !== null && n > 0 && n < 10_000_000 ? n : null;
}

/**
 * A guest rating written out with its scale, e.g. aria-label "Rating 7/10" or "4.5 out of 5 (52 reviews)".
 * Text about the star category is ignored. `bareScale` reads a lone number ("8.2") on that scale, for fields
 * that are known to hold a guest score (a learned `rating` field, a TripAdvisor `data-rating`).
 */
export function parseRatingText(text: string, from: GuestRating["from"], bareScale?: GuestRating["scale"]): GuestRating | null {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean === "" || STAR_CATEGORY.test(clean)) return null;
  const m = SCALED.exec(clean);
  let value: number | null = null;
  let scale: GuestRating["scale"] | null = null;
  if (m?.[1] && m[2]) {
    value = parseNumber(m[1]);
    scale = asScale(Number(m[2]));
  } else if (bareScale) {
    const bare = /(?:^|[^\d.,])(\d{1,3}(?:[.,]\d{1,2})?)(?![\d.,]*\s*(?:%|[£€$]))/.exec(` ${clean}`);
    value = bare?.[1] ? parseNumber(bare[1]) : null;
    scale = bareScale;
  }
  const count = parseReviewCount(clean.replace(SCALED, " "));
  return makeRating(value, scale, count, from);
}

/** A rating from loose parts (structured data, attributes); null unless the value fits the scale. */
export function makeRating(value: number | null, scale: number | null, count: number | null, from: GuestRating["from"]): GuestRating | null {
  const s = asScale(scale);
  if (value === null || s === null || !(value > 0) || value > s) return null;
  return { value: Math.round(value * 100) / 100, scale: s, ...(count !== null && count > 0 ? { count: Math.round(count) } : {}), from };
}

/** The score on 0..1. */
export const normalisedRating = (r: GuestRating): number => r.value / r.scale;

/** Reviews below which the score is pulled toward the typical guest score (and the panel warns of a small sample). */
export const FEW_REVIEWS = 10;
/** Typical guest score across booking sites, on 0..1 (about 4/5 or 8/10): an unknown hotel is assumed to be this. */
const PRIOR = 0.8;

/**
 * Guest score on 0..1 after pulling a small sample toward the typical score: with n reviews the weight of the
 * site's score is n / (n + FEW_REVIEWS), so 3 reviews of 5/5 count for less than 300 reviews of 4.6/5.
 * Without a count the site's score is taken as it is.
 */
export function adjustedRating(r: GuestRating): number {
  const raw = normalisedRating(r);
  if (r.count === undefined) return raw;
  return (r.count * raw + FEW_REVIEWS * PRIOR) / (r.count + FEW_REVIEWS);
}

/**
 * Guest reviews on the one 1-5 scale used everywhere. Guest scores bunch at the top (most hotels sit between
 * 7 and 9 out of 10), so the stars spread that band: 8.8/10 or better = 5, 8.2 = 4, 7.4 = 3, 6.5 = 2, lower = 1.
 * The typical score (0.8) lands on 3, the middle.
 */
export function reviewStars(r: GuestRating): number {
  const a = adjustedRating(r);
  return a >= 0.88 ? 5 : a >= 0.82 ? 4 : a >= 0.74 ? 3 : a >= 0.65 ? 2 : 1;
}

/** True when the site gave a count and it is small. */
export const fewReviews = (r: GuestRating): boolean => r.count !== undefined && r.count < FEW_REVIEWS;

/** The better-founded of two ratings: one with a review count beats one without; otherwise the first. */
export function preferRating(a: GuestRating | undefined, b: GuestRating | undefined): GuestRating | undefined {
  if (!a) return b;
  if (!b) return a;
  return a.count === undefined && b.count !== undefined ? b : a;
}

/** Untrusted (cached, stored) JSON -> a rating, or null. */
export function parseGuestRating(raw: unknown): GuestRating | null {
  const r = asRecord(raw);
  if (!r) return null;
  const from = asString(r["from"]) === "deal-page" ? "deal-page" : "card";
  const rating = makeRating(asNumber(r["value"]), asNumber(r["scale"]), asNumber(r["count"]), from);
  const provider = REVIEW_PROVIDERS.find((p) => p === r["provider"]);
  return rating && provider ? { ...rating, provider } : rating;
}

/** Plain text such as "7.5/10 (184)", for the AI prompt and exports. */
export function ratingText(r: GuestRating): string {
  return `${r.provider === "tripadvisor" ? "TripAdvisor " : r.provider === "trustpilot" ? "Trustpilot " : r.provider === "feefo" ? "Feefo " : ""}${r.value}/${r.scale}${r.count !== undefined ? ` (${r.count} reviews)` : ""}`;
}
