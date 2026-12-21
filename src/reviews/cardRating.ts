import { spacedText } from "../schema/extractor";
import { makeRating, parseNumber, parseRatingText, parseReviewCount, providerIn, type GuestRating } from "./guestRating";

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

  const widget = findProviderRating(card, "card");
  if (widget) return withCount(widget);

  for (const [key, text] of Object.entries(values)) {
    if (!RATING_FIELD.test(key)) continue;
    const n = parseNumber(/\d{1,3}(?:[.,]\d{1,2})?/.exec(text)?.[0] ?? "");
    const scale = FIVE_POINT_PROVIDER.test(key) || (n !== null && n <= 5) ? 5 : 10;
    const r = parseRatingText(text, "card", scale);
    const provider = providerIn(key);
    if (r) return withCount(provider ? { ...r, provider } : r);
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

/** "4.5 of 5 bubbles", TripAdvisor bubble images such as ".../ta_4.5-12345.svg" or "bubble_45.png". */
const BUBBLES_ALT = /(\d(?:[.,]\d)?)\s*(?:of|out of|von|sur|de|su)\s*5\s*(?:bubbles?|bulles?|kreise|burbujas|bolle|punti)?/i;
const BUBBLES_SRC = /(?:ta_|bubble_?|bubbles?\/|rating[_-]?)(\d)(?:[._]?(\d))?(?=[-_./]|$)/i;

/**
 * A review service's score as the booking site shows it (TripAdvisor bubbles, Trustpilot or Feefo stars): an
 * element named after the service carrying a data-rating, a "4.5 of 5 bubbles" label or alt text, or a bubble
 * image, with the review count next to it. Read from the booking site's page only; the service itself is
 * never contacted. Out of 5, like the services themselves.
 */
export function findProviderRating(root: Element, from: GuestRating["from"]): GuestRating | null {
  const candidates = Array.from(root.querySelectorAll("[class], [aria-label], [title], img[alt], img[src]"))
    .filter((el) => providerIn(`${describe(el)} ${el.getAttribute("alt") ?? ""} ${el.getAttribute("src") ?? ""} ${el.getAttribute("data-src") ?? ""}`) !== undefined);
  for (const el of candidates) {
    if (STAR_HINT.test(describe(el)) && !providerIn(describe(el))) continue;
    const provider = providerIn(`${describe(el)} ${el.getAttribute("alt") ?? ""} ${el.getAttribute("src") ?? ""} ${el.getAttribute("data-src") ?? ""}`);
    const value = readBubbles(el);
    if (value === null || !provider) continue;
    const rating = makeRating(value, 5, countNear(el, root), from);
    if (rating) return { ...rating, provider };
  }
  return null;
}

function readBubbles(el: Element): number | null {
  const scope = [el, ...Array.from(el.querySelectorAll("[data-rating], [aria-label], [title], img"))].slice(0, 20);
  for (const node of scope) {
    const data = node.getAttribute("data-rating") ?? node.getAttribute("data-score");
    if (data) {
      const n = parseNumber(data);
      if (n !== null && n > 0 && n <= 5) return n;
    }
    for (const text of [node.getAttribute("aria-label"), node.getAttribute("title"), node.getAttribute("alt")]) {
      const m = text ? BUBBLES_ALT.exec(text) : null;
      if (m?.[1]) return parseNumber(m[1]);
    }
    const src = node.getAttribute("src") ?? node.getAttribute("data-src") ?? "";
    const file = src.split("?")[0]?.split("/").slice(-2).join("/") ?? "";
    const m = BUBBLES_SRC.exec(file);
    if (m?.[1] && providerIn(src)) {
      const n = m[2] !== undefined ? Number(`${m[1]}.${m[2]}`) : Number(m[1]);
      const value = n > 5 ? n / 10 : n; // "bubble_45" = 4.5
      if (value > 0 && value <= 5) return value;
    }
  }
  return null;
}

/** "184 Reviews" in the element or up to three levels around it (but inside `root`). */
function countNear(el: Element, root: Element): number | null {
  for (let node: Element | null = el, hops = 0; node && hops < 4; node = node === root ? null : node.parentElement, hops++) {
    const n = parseReviewCount(spacedText(node));
    if (n !== null) return n;
  }
  return null;
}
