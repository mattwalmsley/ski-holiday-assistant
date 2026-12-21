import { spacedText } from "../schema/extractor";
import { asNumber, asRecord, asString, MONTH_NAMES } from "../util";
import { findGuestRating, findProviderRating } from "./cardRating";
import { makeRating, parseNumber, preferRating, type GuestRating } from "./guestRating";

/** One guest review as sent to the AI: text only, no reviewer name. */
export interface ReviewSnippet {
  readonly text: string;
  /** YYYY-MM, when the review is dated. */
  readonly date?: string;
}

/** What a deal page (or its "all reviews" page) shows of the guest reviews, read without AI. */
export interface PageReviews {
  readonly rating?: GuestRating;
  /** Newest first when dated; at most MAX_SNIPPETS. */
  readonly snippets: readonly ReviewSnippet[];
  /** A same-site link to more reviews ("See all 184 reviews"), when the page has one. Never sent to the AI. */
  readonly moreUrl?: string;
}

/** Reviews kept per deal (deal page and its reviews page together). */
export const MAX_SNIPPETS = 12;
/** Characters kept from one review. */
export const MAX_SNIPPET = 300;
/** Characters of review text per deal, so five deals stay within one modest AI request. */
export const MAX_REVIEW_TEXT = 2400;
const MIN_SNIPPET = 30;

const REVIEW_HINT = /review|testimonial|bewertung|beoordeling|\bavis\b|recensi|opini|rese[nñ]a|valoraci|ressenya|guest-?comment|feedback/i;
const ITEM_HINT = /(review|testimonial|bewertung|beoordeling|avis|recensione|opinion|rese[nñ]a)[-_]?(item|card|entry|body|text|content|comment|tile|block|list-?item)?s?$|^(review|testimonial)s?$/i;
/** Containers that hold many reviews rather than one ("reviews-list", "ReviewsSection"). */
const LIST_HINT = /(reviews|testimonials|bewertungen|beoordelingen|opiniones|recensioni)[-_]?(list|section|container|wrapper|carousel|slider|grid)?$|reviews?[-_]?(list|section|container|wrapper|carousel|slider|grid)$/i;
/** Parts of a review that name or picture the reviewer: removed before anything is read. */
const AUTHOR = /author|reviewer|user-?name|username|nickname|avatar|profile|customer-?name|guest-?name|byline|\bname\b/i;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const PHONE = /(?:\+\d{1,3}[ ()-]*|\b0)\d[\d ()-]{7,}\d/g;
const HANDLE = /(^|\s)@[\w.]{2,}/g;
/** Words that would break out of the fenced block in the prompt. */
const FENCE = /<<<|>>>/g;

const MORE_TEXT = /\b(all|more|read|see|show|view)\b[^<>]{0,25}\b(reviews?|ratings?)\b|\b(reviews?|ratings?)\s*\(\d|alle\s+bewertungen|weitere\s+bewertungen|tous\s+les\s+avis|plus\s+d'avis|todas\s+las\s+(opiniones|rese[nñ]as)|tutte\s+le\s+recensioni|alle\s+beoordelingen|totes\s+les\s+ressenyes/i;
const MORE_PATH = /\/(reviews?|bewertungen|beoordelingen|avis|recensioni|opiniones|guest-?reviews)(\/|$)/i;

const describe = (el: Element): string =>
  [el.getAttribute("class"), el.getAttribute("id"), el.getAttribute("itemprop"), el.getAttribute("data-qa"), el.getAttribute("data-testid"), el.getAttribute("data-test-id"), el.getAttribute("aria-label")]
    .filter(Boolean).join(" ");

/** Masks e-mail addresses, phone numbers and @handles, flattens whitespace and removes prompt fences. */
export function cleanReviewText(text: string, max: number = MAX_SNIPPET): string {
  return text.replace(EMAIL, "[email]").replace(PHONE, "[phone]").replace(HANDLE, "$1[user]").replace(FENCE, " ")
    .replace(/\s+/g, " ").trim().slice(0, max);
}

/** YYYY-MM from an ISO date, "March 2026", "Mar 2026", "12/03/2026" or "2026-03", else undefined. */
export function reviewMonth(text: string): string | undefined {
  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])\b/.exec(text);
  if (iso) return `${iso[1]}-${iso[2]}`;
  const named = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(20\d{2})\b/i.exec(text);
  if (named?.[1] && named[2]) return `${named[2]}-${String(MONTH_NAMES.indexOf(named[1].toLowerCase()) + 1).padStart(2, "0")}`;
  const dmy = /\b\d{1,2}[/.](0?[1-9]|1[0-2])[/.](20\d{2})\b/.exec(text);
  if (dmy?.[1] && dmy[2]) return `${dmy[2]}-${dmy[1].padStart(2, "0")}`;
  return undefined;
}

/**
 * Reads the guest reviews a fetched deal page carries, deterministically: schema.org JSON-LD and microdata
 * (aggregateRating, review), then the page's reviews section (elements named review / testimonial in the
 * store's languages). Reviewer names and avatars are dropped, contact details masked, each review trimmed.
 * `pageUrl` resolves the "more reviews" link, which is kept only when it stays on the same site.
 */
export function readReviews(doc: Document, pageUrl: string): PageReviews {
  let rating: GuestRating | undefined;
  const snippets: ReviewSnippet[] = [];
  const add = (text: string, date?: string): void => {
    const clean = cleanReviewText(text);
    if (clean.length < MIN_SNIPPET || snippets.some((s) => s.text === clean || clean.startsWith(s.text) || s.text.startsWith(clean))) return;
    snippets.push({ text: clean, ...(date ? { date } : {}) });
  };

  for (const node of jsonLdNodes(doc)) {
    const agg = asRecord(node["aggregateRating"]);
    if (agg) rating = preferRating(rating, fromStructured(agg));
    const reviews = node["review"] ?? node["reviews"];
    for (const review of Array.isArray(reviews) ? reviews : [reviews]) {
      const r = asRecord(review);
      const body = asString(r?.["reviewBody"]) ?? asString(r?.["description"]);
      if (body) add(body, reviewMonth(asString(r?.["datePublished"]) ?? ""));
    }
  }

  const micro = doc.querySelector('[itemprop="aggregateRating"]');
  if (micro) {
    const read = (prop: string): number | null => {
      const el = micro.querySelector(`[itemprop="${prop}"]`) ?? (micro.getAttribute("itemprop") === prop ? micro : null);
      return el ? parseNumber(el.getAttribute("content") ?? el.textContent ?? "", prop.endsWith("Count")) : null;
    };
    const value = read("ratingValue");
    rating = preferRating(rating, makeRating(value, read("bestRating") ?? (value !== null && value <= 5 ? 5 : 10), read("reviewCount") ?? read("ratingCount"), "deal-page") ?? undefined);
  }
  for (const item of Array.from(doc.querySelectorAll('[itemprop="review"]'))) {
    const body = item.querySelector('[itemprop="reviewBody"], [itemprop="description"]');
    const date = item.querySelector('[itemprop="datePublished"]');
    if (body) add(spacedText(withoutAuthors(body)), reviewMonth(date?.getAttribute("content") ?? date?.getAttribute("datetime") ?? date?.textContent ?? ""));
  }

  const section = reviewSection(doc);
  if (section) {
    if (!rating) rating = asDealPage(findGuestRating(section));
    if (snippets.length < MAX_SNIPPETS) {
      for (const item of reviewItems(section)) {
        const time = item.querySelector("time[datetime]");
        const date = reviewMonth(time?.getAttribute("datetime") ?? "") ?? reviewMonth(spacedText(item));
        add(spacedText(withoutAuthors(item)), date);
        if (snippets.length >= MAX_SNIPPETS * 2) break;
      }
    }
  }

  // A review service's score shown on the page (e.g. a TripAdvisor bubble widget), when the site has no own score.
  if (!rating && doc.body) rating = findProviderRating(doc.body, "deal-page") ?? undefined;

  const moreUrl = findMoreReviewsUrl(doc, pageUrl);
  return { ...(rating ? { rating } : {}), snippets: limitSnippets(snippets), ...(moreUrl ? { moreUrl } : {}) };
}

/** Both pages' reviews as one: the better-founded rating, the snippets without repeats, newest first. */
export function mergeReviews(a: PageReviews, b: PageReviews): PageReviews {
  const rating = preferRating(a.rating, b.rating);
  const seen = new Set<string>();
  const all = [...a.snippets, ...b.snippets].filter((s) => (seen.has(s.text) ? false : (seen.add(s.text), true)));
  return { ...(rating ? { rating } : {}), snippets: limitSnippets(all) };
}

export const hasReviews = (r: PageReviews | undefined): r is PageReviews => r !== undefined && (r.rating !== undefined || r.snippets.length > 0);

/** Newest dated reviews first (undated keep page order, after them), capped by count and total length. */
function limitSnippets(snippets: readonly ReviewSnippet[]): ReviewSnippet[] {
  const ordered = snippets.map((s, i) => ({ s, i })).sort((x, y) => {
    if (x.s.date && y.s.date) return y.s.date.localeCompare(x.s.date) || x.i - y.i;
    return (x.s.date ? 0 : 1) - (y.s.date ? 0 : 1) || x.i - y.i;
  }).map((x) => x.s);
  const out: ReviewSnippet[] = [];
  let used = 0;
  for (const s of ordered) {
    if (out.length >= MAX_SNIPPETS || used + s.text.length > MAX_REVIEW_TEXT) break;
    out.push(s);
    used += s.text.length;
  }
  return out;
}

const asDealPage = (r: GuestRating | null): GuestRating | undefined => (r ? { ...r, from: "deal-page" } : undefined);

function fromStructured(agg: Readonly<Record<string, unknown>>): GuestRating | undefined {
  const num = (v: unknown, integer = false): number | null => asNumber(v) ?? (typeof v === "string" ? parseNumber(v, integer) : null);
  const value = num(agg["ratingValue"]);
  const best = num(agg["bestRating"]) ?? (value !== null && value <= 5 ? 5 : null);
  return makeRating(value, best, num(agg["reviewCount"], true) ?? num(agg["ratingCount"], true), "deal-page") ?? undefined;
}

/** Every object in the page's JSON-LD (bounded walk; JSON.parse only, nothing is executed). */
function jsonLdNodes(doc: Document): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const walk = (value: unknown, depth: number): void => {
    if (out.length > 300 || depth > 6) return;
    if (Array.isArray(value)) {
      for (const v of value) walk(v, depth + 1);
      return;
    }
    const r = asRecord(value);
    if (!r) return;
    out.push(r);
    for (const v of Object.values(r)) if (typeof v === "object" && v !== null) walk(v, depth + 1);
  };
  for (const script of Array.from(doc.querySelectorAll('script[type="application/ld+json"]')).slice(0, 20)) {
    try {
      walk(JSON.parse(script.textContent ?? ""), 0);
    } catch {
      // Broken JSON-LD is common; skip it.
    }
  }
  return out;
}

/** The page's reviews section: the largest-text element named like a review list, or a heading's section. */
function reviewSection(doc: Document): Element | null {
  const body = doc.body;
  if (!body) return null;
  let best: Element | null = null;
  let bestScore = 0;
  for (const el of Array.from(body.querySelectorAll("section, div, ul, ol, article, aside"))) {
    const hint = describe(el);
    if (!REVIEW_HINT.test(hint) || el.closest("nav, header, footer, form, [role='navigation']")) continue;
    const length = (el.textContent ?? "").length;
    const score = (LIST_HINT.test(hint) ? 2 : 1) * Math.min(length, 20_000);
    if (length >= 80 && score > bestScore) {
      best = el;
      bestScore = score;
    }
  }
  if (best) return best;
  for (const heading of Array.from(body.querySelectorAll("h2, h3"))) {
    if (!/\b(guest|customer|traveller|traveler)?\s*reviews?\b|bewertungen|avis|recensioni|opiniones|beoordelingen/i.test(heading.textContent ?? "")) continue;
    const container = heading.closest("section, article") ?? heading.parentElement;
    if (container && container !== body && (container.textContent ?? "").length >= 80) return container;
  }
  return null;
}

/** Single reviews inside the section: elements named like one review, else the section's children. */
function reviewItems(section: Element): Element[] {
  const named = Array.from(section.querySelectorAll("*")).filter((el) => {
    const t = tokens(el);
    return t.some((x) => ITEM_HINT.test(x)) && !t.some((x) => LIST_HINT.test(x));
  });
  // The outermost named elements are the reviews (a review's own text / date parts are named too). One named
  // wrapper around several named reviews is a list, so step inside it.
  const outermost = (els: readonly Element[]): Element[] => els.filter((el) => !els.some((o) => o !== el && o.contains(el)));
  let items = outermost(named);
  const only = items[0];
  if (items.length === 1 && only) {
    const inner = outermost(named.filter((el) => el !== only && only.contains(el)));
    if (inner.length >= 2) items = inner;
  }
  if (items.length > 0) return items;
  let level: Element[] = [section];
  for (let depth = 0; depth < 4; depth++) {
    const children = level.flatMap((el) => Array.from(el.children)).filter((c) => (c.textContent ?? "").trim().length >= MIN_SNIPPET);
    if (children.length >= 2) return children;
    if (children.length === 0) break;
    level = children;
  }
  return [];
}

/** Class / id / itemprop words, with BEM parts split and styled-components hashes ("-sc-8085a599-0") cut off. */
function tokens(el: Element): string[] {
  return describe(el).split(/\s+|__/).map((t) => t.replace(/-sc-[\w]+(-\d+)?$/, "")).filter((t) => t !== "");
}

function withoutAuthors(el: Element): Element {
  const copy = el.cloneNode(true) as Element;
  for (const node of Array.from(copy.querySelectorAll("img, svg, picture, button, script, style, time, [itemprop='author'], [itemprop='datePublished'], [rel='author']"))) node.remove();
  for (const node of Array.from(copy.querySelectorAll("[class], [itemprop], [data-qa], [data-testid]"))) {
    if (AUTHOR.test(describe(node))) node.remove();
  }
  return copy;
}

function findMoreReviewsUrl(doc: Document, pageUrl: string): string | undefined {
  let page: URL;
  try {
    page = new URL(pageUrl);
  } catch {
    return undefined;
  }
  for (const a of Array.from(doc.querySelectorAll("a[href]"))) {
    const href = a.getAttribute("href") ?? "";
    if (href === "" || href.startsWith("#") || /^(javascript|mailto|tel):/i.test(href)) continue;
    const label = `${a.textContent ?? ""} ${a.getAttribute("aria-label") ?? ""} ${a.getAttribute("title") ?? ""}`;
    let url: URL;
    try {
      url = new URL(href, page);
    } catch {
      continue;
    }
    if (url.origin !== page.origin) continue;
    if (!MORE_TEXT.test(label) && !MORE_PATH.test(url.pathname)) continue;
    url.hash = "";
    const same = new URL(page.href);
    same.hash = "";
    if (url.href === same.href) continue;
    return url.href;
  }
  return undefined;
}
