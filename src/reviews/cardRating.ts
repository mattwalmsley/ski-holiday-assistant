import { spacedText } from "../schema/extractor";
import { makeRating, parseNumber, parseRatingText, parseReviewCount, type GuestRating } from "./guestRating";

/** Learned schema fields that hold a guest score or a review count (the discovery prompt suggests `rating`). */
const RATING_FIELD = /^(guest_?|review_?|customer_?|user_?)?(rating|score)s?$|^(tripadvisor|trustpilot|feefo)(_rating|_score)?$/i;
const COUNT_FIELD = /^(review|rating)s?_?count$|^(number|num)_of_reviews$|^reviews$/i;
/** Attribute text that labels a guest score (any language the store supports). */
const LABEL = /rating|score|review|bewert|beoordel|\bnote\b|valutaz|puntuaci|valoraci|avis|opini/i;
/** Review services whose scores are out of 5 (TripAdvisor bubbles, Trustpilot, Feefo stars). */
const FIVE_POINT_PROVIDER = /trip-?advisor|trustpilot|feefo|google/i;
/** Hints that a data-rating belongs to guest reviews rather than the star category. */
const GUEST_HINT = /trip-?advisor|trustpilot|feefo|zoover|holidaycheck|review|guest|customer|user-?rating/i;
const STAR_HINT = /\bstars?\b|star-?rating|stars?_|sterne|category/i;

const describe = (el: Element): string => [el.getAttribute("class"), el.getAttribute("aria-label"), el.getAttribute("title"), el.getAttribute("data-qa"), el.getAttribute("data-testid")].filter(Boolean).join(" ");

/**
 * The guest rating a results card shows, read deterministically (no AI): a learned `rating` field, an
 * aria-label / title such as "Rating 7/10", a TripAdvisor-style `data-rating`, or schema.org microdata,
 * plus a review count from the card text ("184 Reviews"). The hotel's star category is never taken for it.
 */
export function findGuestRating(card: Element, values: Readonly<Record<string, string>> = {}): GuestRating | null {
  const cardText = spacedText(card);
  const countField = Object.entries(values).find(([k]) => COUNT_FIELD.test(k))?.[1];
  const bareCount = countField && /^\(?\d[\d,.]*\)?$/.test(countField.trim()) ? parseNumber(countField.replace(/[()]/g, ""), true) : null;
  const count = (countField ? parseReviewCount(countField) ?? bareCount : null) ?? parseReviewCount(cardText);
  const withCount = (r: GuestRating | null): GuestRating | null => (r && r.count === undefined && count !== null ? { ...r, count } : r);

  for (const [key, text] of Object.entries(values)) {
    if (!RATING_FIELD.test(key)) continue;
    const n = parseNumber(/\d{1,3}(?:[.,]\d{1,2})?/.exec(text)?.[0] ?? "");
    const scale = FIVE_POINT_PROVIDER.test(key) || (n !== null && n <= 5) ? 5 : 10;
    const r = parseRatingText(text, "card", scale);
    if (r) return withCount(r);
  }

  for (const el of Array.from(card.querySelectorAll("[aria-label], [title]"))) {
    for (const attr of ["aria-label", "title"]) {
      const label = el.getAttribute(attr) ?? "";
      if (!LABEL.test(label)) continue;
      const r = parseRatingText(label, "card");
      if (r) return withCount(r);
    }
  }

  for (const el of Array.from(card.querySelectorAll("[data-rating], [data-score], [data-review-score]"))) {
    const hint = describe(el);
    if (!GUEST_HINT.test(hint) || STAR_HINT.test(hint)) continue;
    const raw = el.getAttribute("data-rating") ?? el.getAttribute("data-score") ?? el.getAttribute("data-review-score") ?? "";
    const value = parseNumber(raw);
    const scale = FIVE_POINT_PROVIDER.test(hint) || (value !== null && value <= 5) ? 5 : 10;
    const r = makeRating(value, scale, null, "card");
    if (r) return withCount(r);
  }

  const micro = card.querySelector('[itemprop="aggregateRating"]');
  if (micro) {
    const read = (prop: string): number | null => {
      const el = micro.querySelector(`[itemprop="${prop}"]`);
      return el ? parseNumber(el.getAttribute("content") ?? el.textContent ?? "", prop.endsWith("Count")) : null;
    };
    const value = read("ratingValue");
    const best = read("bestRating") ?? (value !== null && value <= 5 ? 5 : 10);
    const r = makeRating(value, best, read("reviewCount") ?? read("ratingCount"), "card");
    if (r) return withCount(r);
  }
  return null;
}
