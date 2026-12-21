import type { FieldRule } from "../types";

/** Longest deal URL kept; longer ones are usually tracking blobs and are not worth storing. */
const MAX_URL = 2000;
/** Anchor text that means "open this deal" on the sites we know (en, de, fr, nl, es, it). */
const OPEN_WORDS = /^(view|details?|more info|see (deal|details|hotel|offer)|show|book|continue|select|choose|bekijk|ansehen|details ansehen|zum angebot|voir|choisir|ver|vedi|scopri)\b/i;
/** Hrefs that lead somewhere other than the deal page itself. */
const NOT_A_DEAL = /(^|[/#?=])(reviews?|photos?|gallery|map|flights?|login|sign-?in|account|basket|checkout|wishlist|favou?rites?|compare|share|print)([/#?=&.]|$)/i;

/**
 * Absolute http(s) URL for a link found on a results page, or null. Relative links resolve against the page,
 * `javascript:`, `mailto:` and in-page anchors are refused, and the `#` part is dropped when it would only
 * scroll the results page.
 */
export function normaliseDealUrl(raw: string | null | undefined, base: string): string | null {
  const value = (raw ?? "").trim();
  if (value === "" || value.startsWith("#")) return null;
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  let page: URL | null = null;
  try {
    page = new URL(base);
  } catch {
    page = null;
  }
  // Same document as the results page (only the hash differs): not a link to the deal.
  if (page && url.origin === page.origin && url.pathname === page.pathname && url.search === page.search) return null;
  return url.href.length <= MAX_URL ? url.href : null;
}

interface Scored {
  readonly url: string;
  readonly score: number;
  readonly order: number;
}

const squash = (text: string): string => text.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * The deal's own page from a results card, found without AI:
 * 1. the card is a link, or sits inside one (whole-card links);
 * 2. otherwise the card's links are scored: one that wraps the listing name, or whose label is the name, wins;
 *    "View" / "Details" buttons come next; links to reviews, photos, maps, flights or the basket are skipped.
 * When no link names the deal, the field the AI learned for this site (`link`, passed as `learned`) decides,
 * and only then the first remaining link.
 */
export function findDealUrl(card: Element, name: string | null, learned?: FieldRule): string | null {
  const base = card.ownerDocument.baseURI;
  const outer = card.closest("a[href]");
  const own = outer ? normaliseDealUrl(outer.getAttribute("href"), base) : null;
  if (own) return own;

  const wanted = name ? squash(name) : "";
  const candidates: Scored[] = [];
  Array.from(card.querySelectorAll("a[href], [data-href], [data-url]")).forEach((el, order) => {
    const raw = el.getAttribute("href") ?? el.getAttribute("data-href") ?? el.getAttribute("data-url");
    const url = normaliseDealUrl(raw, base);
    if (!url) return;
    const parsed = new URL(url);
    if (NOT_A_DEAL.test(parsed.pathname + parsed.search + parsed.hash)) return;
    const text = squash(el.textContent ?? "");
    const label = squash(el.getAttribute("aria-label") ?? el.getAttribute("title") ?? "");
    let score = 1;
    if (wanted !== "" && (text.includes(wanted) || label === wanted || (label !== "" && wanted.includes(label) && label.length > 6))) score += 4;
    else if (OPEN_WORDS.test(text) || OPEN_WORDS.test(label)) score += 2;
    if (el.getAttribute("aria-hidden") === "true") score -= 1; // photo carousels repeat the link; prefer the visible one
    candidates.push({ url, score, order });
  });
  const best = candidates.sort((a, b) => b.score - a.score || a.order - b.order)[0];
  // A link that names the deal or says "View" is trusted; any other link only when the AI's choice finds nothing.
  if (best && best.score >= 3) return best.url;
  return (learned ? fromLearnedRule(card, learned, base) : null) ?? best?.url ?? null;
}

/** The AI's `link` field: the attribute it named (href by default) on the element it picked, or that element's nearest link. */
function fromLearnedRule(card: Element, rule: FieldRule, base: string): string | null {
  const target = rule.selector === "" ? card : card.querySelector(rule.selector);
  if (!target) return null;
  const attr = rule.attribute ?? "href";
  const raw = target.getAttribute(attr) ?? target.closest("a[href]")?.getAttribute("href") ?? target.querySelector("a[href]")?.getAttribute("href");
  return normaliseDealUrl(raw, base);
}

/** Schema field keys that hold the deal link rather than listing text (kept out of `extras`, never sent to the AI). */
export const LINK_FIELDS: ReadonlySet<string> = new Set(["link", "url", "deal_url", "detail_url"]);

/**
 * Where to send the user for a saved deal: its own page when known, otherwise the results page with a text
 * fragment so Chrome scrolls to and highlights the listing name (pages never see the `:~:` part).
 */
export function dealHref(dealUrl: string | undefined, pageUrl: string, name: string): string | null {
  for (const candidate of [dealUrl, pageUrl]) {
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      if (url.protocol !== "https:" && url.protocol !== "http:") continue;
      if (candidate === dealUrl) return url.href;
      const words = name.replace(/\s+/g, " ").trim().slice(0, 80);
      if (words === "") return url.href;
      // Appended to any existing fragment, so single-page apps that route on the hash still land on their view.
      return `${url.href.replace(/#$/, "")}${url.hash ? "" : "#"}:~:text=${encodeURIComponent(words).replace(/-/g, "%2D")}`;
    } catch {
      // try the next one
    }
  }
  return null;
}
