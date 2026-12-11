/**
 * Decides whether a page may be analysed at all. Account, booking and checkout pages carry personal and
 * payment details, so nothing from them is ever sent to an AI provider, manually or automatically.
 * Pure string checks, DOM-free (the content script adds what only the page can tell: password or card fields).
 */
export type BlockReason = "not-web" | "checkout" | "account" | "sensitive-fields";

/** Path segments (or segment prefixes) that mean the user is booking, paying or signed in. */
const CHECKOUT_SEGMENTS: readonly RegExp[] = [
  /^checkout/, /^basket$/, /^cart$/, /^payment/, /^pay$/, /^booking(s)?$/, /^book$/, /^bookingform/, /^book-?now$/,
  /^passenger/, /^travell?er-?details/, /^your-?details$/, /^confirm(ation)?$/, /^extras-?and-?checkout/, /^order/,
];
const ACCOUNT_SEGMENTS: readonly RegExp[] = [
  /^account$/, /^my-?account/, /^myaccount/, /^login$/, /^log-?in$/, /^signin$/, /^sign-?in$/, /^sign-?up$/, /^register$/,
  /^profile$/, /^my-?booking/, /^manage-?booking/, /^mybooking/, /^my-?trips?$/, /^wishlist$/, /^favou?rites$/,
];

export class PageGuard {
  constructor(
    private readonly checkout: readonly RegExp[] = CHECKOUT_SEGMENTS,
    private readonly account: readonly RegExp[] = ACCOUNT_SEGMENTS,
  ) {}

  /** Null when the URL may be analysed, otherwise why not. */
  checkUrl(url: string): BlockReason | null {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return "not-web";
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "not-web";
    const segments = parsed.pathname.toLowerCase().split("/").filter((s) => s !== "");
    if (segments.some((s) => this.account.some((re) => re.test(s)))) return "account";
    if (segments.some((s) => this.checkout.some((re) => re.test(s)))) return "checkout";
    const host = parsed.hostname.toLowerCase();
    if (/^(checkout|secure|pay|payments?|account|login|my)\./.test(host)) return host.startsWith("my.") || host.startsWith("account") || host.startsWith("login") ? "account" : "checkout";
    return null;
  }
}
