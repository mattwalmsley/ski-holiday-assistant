import { PageGuard } from "../context/pageGuard";
import { spacedText } from "../schema/extractor";
import type { Fetcher } from "../util";
import { hasReviews, mergeReviews, readReviews, type PageReviews } from "../reviews/pageReviews";

/** Most text kept from one deal page, so five pages fit one modest AI request. */
export const MAX_PAGE_TEXT = 3500;
/** Pages with less readable text than this were rendered by script (or are an error page): nothing to read. */
const MIN_PAGE_TEXT = 200;
/** Bytes of HTML read from one page; anything past it is ignored. */
const MAX_HTML = 1_500_000;

/** Parts of a page that are chrome, not the deal: menus, sign-in boxes, cookie banners, forms. */
const NOISE = "script, style, noscript, template, svg, iframe, nav, header, footer, aside, form, button, select, input, textarea, [hidden], [aria-hidden='true'], [role='navigation'], [role='banner'], [role='contentinfo'], [role='dialog']";
/** Words that mark the sentences worth keeping when a page is too long to send whole. */
const KEYWORDS = /includ|inclus|inklusiv|incluid|lift ?pass|ski ?pass|forfait|skipass|board|pension|catered|self[- ]catering|transfer|ski[- ]in|ski[- ]out|piste|slope|lift|metres|meters|\d+ ?m\b|km\b|room|apartment|chalet|equipment|rental|hire|deposit|cancel/i;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
/** International (+44 ...) or national (0161 ...) phone numbers; dates such as 2027-03-13 are left alone. */
const PHONE = /(?:\+\d{1,3}[ ()-]*|\b0)\d[\d ()-]{7,}\d/g;
/** North American numbers: (212) 555-1234, 212-555-1234, 212.555.1234, 8005550100. */
const PHONE_NA = /(?:\(\d{3}\)\s?|\b\d{3}[ .-])\d{3}[ .-]\d{4}\b|\b\d{10}\b/g;

/**
 * The readable text of a deal page, trimmed for the AI: menus, headers, footers, forms and dialogs are dropped,
 * e-mail addresses and phone numbers are masked, and a long page keeps its opening plus the passages that
 * mention inclusions, the ski pass, board, transfers, rooms and distances to the slopes.
 */
export function readableText(doc: Document, max: number = MAX_PAGE_TEXT): string {
  const root = (doc.querySelector("main, [role='main'], article") ?? doc.body)?.cloneNode(true) as Element | undefined;
  if (!root) return "";
  for (const el of Array.from(root.querySelectorAll(NOISE))) el.remove();
  const text = spacedText(root).replace(EMAIL, "[email]").replace(PHONE, "[phone]").replace(PHONE_NA, "[phone]");
  if (text.length <= max) return text;
  const head = text.slice(0, Math.floor(max * 0.4));
  const passages: string[] = [];
  let used = head.length;
  for (const sentence of text.slice(head.length).split(/(?<=[.!?])\s+|\s{2,}|\s[|•·]\s/)) {
    if (!KEYWORDS.test(sentence)) continue;
    const piece = sentence.slice(0, 300);
    if (used + piece.length + 3 > max) break;
    passages.push(piece);
    used += piece.length + 3;
  }
  return [head, ...passages].join(" … ");
}

export interface ReadPage {
  readonly url: string;
  /** Null when the page could not be read; `reason` says why (for the debug report). */
  readonly text: string | null;
  readonly reason?: "other-site" | "blocked" | "http" | "not-html" | "timeout" | "too-little-text" | "sensitive" | "error";
  /** Guest reviews found on the page and on its "more reviews" page, when any. */
  readonly reviews?: PageReviews;
  /** Whether a same-site "more reviews" page was read too (for the debug report). */
  readonly reviewsPage?: "read" | "failed";
}

export interface ReaderOptions {
  readonly timeoutMs: number;
  /** Pause between pages, so a run never bursts requests at the booking site. */
  readonly gapMs: number;
  readonly sleep: (ms: number) => Promise<void>;
}

const DEFAULT_OPTIONS: ReaderOptions = { timeoutMs: 10_000, gapMs: 600, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

/**
 * Reads deal pages from inside the results page (content script), one at a time. Only pages on the results
 * page's own origin are fetched, with that site's normal same-origin cookies, exactly as a click would load
 * them: no extra host permission is involved and nothing goes to any other site. Checkout, account and
 * sign-in pages, and pages with password or card fields, are never read. Each page's guest reviews are read too,
 * and its own "See all reviews" link is followed once when it stays on the same site (one hop, never further).
 */
export class SameOriginPageReader {
  constructor(
    private readonly fetcher: Fetcher,
    private readonly origin: string,
    private readonly parse: (html: string) => Document,
    private readonly options: ReaderOptions = DEFAULT_OPTIONS,
    private readonly guard: PageGuard = new PageGuard(),
  ) {}

  async read(urls: readonly string[]): Promise<ReadPage[]> {
    const out: ReadPage[] = [];
    for (let i = 0; i < urls.length; i++) {
      const url = urls[i] ?? "";
      if (i > 0) await this.options.sleep(this.options.gapMs);
      out.push(await this.readOne(url));
    }
    return out;
  }

  private async readOne(url: string): Promise<ReadPage> {
    const got = await this.fetchDoc(url);
    if ("reason" in got) return { url, text: null, reason: got.reason };
    const text = readableText(got.doc);
    const onPage = readReviews(got.doc, got.landed);
    let reviews: PageReviews | undefined = onPage;
    let reviewsPage: ReadPage["reviewsPage"];
    // One hop only: the deal page's own "See all reviews" link, on the same site, never a link found there.
    if (onPage.moreUrl) {
      await this.options.sleep(this.options.gapMs);
      const more = await this.fetchDoc(onPage.moreUrl);
      if ("doc" in more) {
        reviews = mergeReviews(onPage, readReviews(more.doc, more.landed));
        reviewsPage = "read";
      } else {
        reviews = mergeReviews(onPage, { snippets: [] });
        reviewsPage = "failed";
      }
    }
    const withReviews = { ...(hasReviews(reviews) ? { reviews: mergeReviews(reviews, { snippets: [] }) } : {}), ...(reviewsPage ? { reviewsPage } : {}) };
    if (text.length >= MIN_PAGE_TEXT) return { url, text, ...withReviews };
    // A script-built page can still carry its reviews in structured data.
    return hasReviews(reviews) ? { url, text: "", ...withReviews } : { url, text: null, reason: "too-little-text" };
  }

  /** Fetches one same-site page and parses it, or says why it can't be read. */
  private async fetchDoc(url: string): Promise<{ doc: Document; landed: string } | { reason: NonNullable<ReadPage["reason"]> }> {
    if (!this.sameOrigin(url)) return { reason: "other-site" };
    if (this.guard.checkUrl(url) !== null) return { reason: "blocked" };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs);
    try {
      const response = await this.fetcher(url, { credentials: "same-origin", redirect: "follow", signal: controller.signal, headers: { Accept: "text/html" } });
      // A redirect to another site or to a sign-in page is not the deal page.
      const landed = response.url || url;
      if (!this.sameOrigin(landed)) return { reason: "other-site" };
      if (this.guard.checkUrl(landed) !== null) return { reason: "blocked" };
      if (!response.ok) return { reason: "http" };
      if (!/html/i.test(response.headers.get("content-type") ?? "text/html")) return { reason: "not-html" };
      const doc = this.parse((await response.text()).slice(0, MAX_HTML));
      if (isSensitive(doc)) return { reason: "sensitive" };
      return { doc, landed };
    } catch (err) {
      return { reason: err instanceof Error && err.name === "AbortError" ? "timeout" : "error" };
    } finally {
      clearTimeout(timer);
    }
  }

  private sameOrigin(url: string): boolean {
    try {
      return new URL(url).origin === this.origin;
    } catch {
      return false;
    }
  }
}

const PAYMENT_FIELDS = 'input[autocomplete^="cc-"], input[name*="cardnumber" i], input[id*="cardnumber" i], input[name*="card_number" i], input[name*="cvv" i], input[name*="cvc" i]';

/**
 * A fetched page has no layout, so hidden sign-in pop-ups can't be told apart by size as on the live page:
 * password boxes in the site header, menus and dialogs are ignored; anywhere else, or any card field, means
 * a checkout or sign-in page, which is never read.
 */
function isSensitive(doc: Document): boolean {
  if (doc.querySelector(PAYMENT_FIELDS)) return true;
  return Array.from(doc.querySelectorAll('input[type="password"]'))
    .some((input) => !input.closest("header, nav, aside, dialog, template, [role='dialog'], [hidden], [aria-hidden='true']"));
}
