import type { LocaleFormat } from "../i18n/format";
import type { Translator } from "../i18n/translator";
import { listingGuestRating } from "../compare/ratings";
import { fewReviews, reviewStars, type GuestRating, type ReviewProvider } from "../reviews/guestRating";

/** Brand names stay as they are in every language. */
const PROVIDER_NAME: Readonly<Record<ReviewProvider, string>> = { tripadvisor: "TripAdvisor", trustpilot: "Trustpilot", feefo: "Feefo" };
import { REVIEW_THEMES, type Listing, type ReviewSummary, type ReviewTheme, type ReviewTone } from "../types";

/** Fewer reviews read than this and the AI summary carries a "treat with care" line. */
export const LOW_SAMPLE = 5;

const THEME_KEY: Readonly<Record<ReviewTheme, string>> = {
  slopeAccess: "themeSlopeAccess", snow: "themeSnow", food: "themeFood", cleanliness: "themeCleanliness", noise: "themeNoise",
  staff: "themeStaff", rooms: "themeRooms", families: "themeFamilies", beginners: "themeBeginners", value: "themeValue",
};
const TONE_KEY: Readonly<Record<ReviewTone, string>> = { good: "toneGood", mixed: "toneMixed", poor: "tonePoor" };

/** "7.5/10 · 184 reviews", for the chip, the comparison table and exports. */
export function guestRatingLabel(r: GuestRating, tr: Translator, format: Pick<LocaleFormat, "number">): string {
  const value = format.number(r.value, 1);
  const score = r.provider
    ? tr.t("reviewsScoreProvider", PROVIDER_NAME[r.provider], value, String(r.scale))
    : tr.t("reviewsScore", value, String(r.scale));
  return r.count !== undefined ? `${score} · ${tr.t("reviewsCount", format.number(r.count, 0))}` : score;
}

/**
 * Guest reviews on a deal card: a chip with the site's guest score (a fact read from the page, solid) and the
 * AI's one-line summary (dashed and labelled, like every AI judgement), plus the full breakdown for
 * "Why these ratings": how the score became stars, what guests liked and disliked, and how much was read.
 */
export class ReviewView {
  constructor(private readonly doc: Document, private readonly tr: Translator, private readonly format: LocaleFormat) {}

  /** The line under the card's meta, or null when the listing has neither a guest score nor a summary. */
  chip(listing: Listing): HTMLElement | null {
    const rating = listingGuestRating(listing);
    const summary = listing.pageDetails?.reviews;
    if (!rating && !summary?.summary) return null;
    const line = this.node("p", "reviews-line");
    if (rating) {
      const chip = this.node("span", "reviews-chip", guestRatingLabel(rating, this.tr, this.format));
      chip.title = rating.provider
        ? this.tr.t("reviewsFromProvider", PROVIDER_NAME[rating.provider])
        : this.tr.t(rating.from === "deal-page" ? "reviewsFromPage" : "reviewsFromCard");
      line.append(chip);
      if (fewReviews(rating)) {
        const few = this.node("span", "reviews-few", this.tr.t("reviewsFew"));
        few.title = this.tr.t("reviewsFewTitle");
        line.append(few);
      }
    }
    if (summary?.summary) {
      const text = this.node("span", "reviews-summary", summary.summary);
      text.title = this.tr.t("reviewsAiTitle");
      line.append(text);
    }
    return line;
  }

  /** The "Guest reviews" block inside "Why these ratings". */
  details(listing: Listing): HTMLElement | null {
    const rating = listingGuestRating(listing);
    const summary = listing.pageDetails?.reviews;
    if (!rating && !summary) return null;
    const box = this.node("div", "reviews-detail");
    box.append(this.node("h4", undefined, this.tr.t("reviewsHeading")));
    if (rating) {
      box.append(this.node("p", undefined, this.tr.t("reviewsStarsLine", guestRatingLabel(rating, this.tr, this.format), String(reviewStars(rating)))));
      if (fewReviews(rating)) box.append(this.node("p", "hint", this.tr.t("reviewsFewTitle")));
    }
    if (summary) box.append(...this.summaryBlocks(summary));
    return box;
  }

  private summaryBlocks(s: ReviewSummary): HTMLElement[] {
    const out: HTMLElement[] = [];
    const head = this.node("p", "reviews-ai");
    head.append(this.node("span", "guess", this.tr.t("reviewsAiTag")));
    if (s.summary) head.append(" ", s.summary);
    out.push(head);
    const list = (labelKey: string, items: readonly string[], className: string): void => {
      if (items.length === 0) return;
      const p = this.node("p", "reviews-list-label", this.tr.t(labelKey));
      const ul = this.node("ul", className);
      for (const item of items) ul.append(this.node("li", undefined, item));
      out.push(p, ul);
    };
    list("reviewsPros", s.pros, "reviews-pros");
    list("reviewsCons", s.cons, "reviews-cons");
    const themes = REVIEW_THEMES.filter((t) => s.themes[t] !== undefined);
    if (themes.length > 0) {
      const tags = this.node("p", "reviews-themes");
      for (const theme of themes) {
        const tone = s.themes[theme] as ReviewTone;
        tags.append(this.node("span", `reviews-theme tone-${tone}`, `${this.tr.t(THEME_KEY[theme])}: ${this.tr.t(TONE_KEY[tone])}`), " ");
      }
      out.push(tags);
    }
    const basis = s.newest
      ? this.tr.t("reviewsBasis", String(s.reviewsRead), this.format.month(Number(s.newest.slice(5, 7))) + " " + s.newest.slice(0, 4))
      : this.tr.t("reviewsBasisUndated", String(s.reviewsRead));
    out.push(this.node("p", "hint", basis));
    if (s.reviewsRead < LOW_SAMPLE) out.push(this.node("p", "hint reviews-low", this.tr.t("reviewsLowSample", String(s.reviewsRead))));
    return out;
  }

  private node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
    const n = this.doc.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined) n.textContent = text;
    return n;
  }
}
