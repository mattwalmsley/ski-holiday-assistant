import { describe, expect, it } from "vitest";
import { DealPageEnricher, DealPagesPreference, MAX_DEAL_PAGES, parseDealDetails } from "../src/enrich/dealPages";
import { readableText, SameOriginPageReader, type ReadPage } from "../src/enrich/pageText";
import { AnalysisService, type PageGateway } from "../src/background/service";
import type { ResortDataSource } from "../src/climate/openMeteo";
import { CardFinder } from "../src/dom/cardFinder";
import { PageSampler } from "../src/dom/pageSampler";
import { DomReducer } from "../src/dom/reducer";
import { SchemaCache, type KeyValueStore } from "../src/schema/cache";
import { SchemaExtractor } from "../src/schema/extractor";
import { SchemaValidator } from "../src/schema/validator";
import { NullDebugSink } from "../src/debug";
import type { ExtractionSchema, Listing, ResortClimate } from "../src/types";
import { ScriptedLlm, loadFixture } from "./helpers";
import { SUNWEB_SCHEMA } from "./realPages.test";

const parse = (html: string): Document => new DOMParser().parseFromString(html, "text/html");
const memory = (): KeyValueStore & { data: Map<string, unknown> } => {
  const data = new Map<string, unknown>();
  return { data, get: async (k) => data.get(k), set: async (k, v) => void data.set(k, v), remove: async (k) => void data.delete(k) };
};

const DEAL_PAGE = `<html><body>
  <header><a href="/login">Sign in</a> Hello Matt <input type="password"></header>
  <nav>Ski | Summer | Cities</nav>
  <main><h1>Hotel Alpina, Tignes</h1>
    <p>Departing 2027-03-13 for 7 nights. Half board. Call us on +44 20 7946 0958 or mail sales@example-ski.com.</p>
    <p>Your price includes flights, transfers, a 6-day lift pass and ski hire. 150 m from the Palafour lift.</p>
    <form><input name="q"></form>
  </main>
  <footer>© Example Ski</footer>
</body></html>`;

describe("readableText", () => {
  it("keeps the deal text, drops menus, header, footer and forms, and masks e-mail and phone numbers", () => {
    const text = readableText(parse(DEAL_PAGE));
    expect(text).toContain("Hotel Alpina, Tignes");
    expect(text).toContain("6-day lift pass");
    expect(text).toContain("2027-03-13"); // dates are not phone numbers
    expect(text).not.toMatch(/Sign in|Hello Matt|Summer|© Example/);
    expect(text).not.toContain("sales@example-ski.com");
    expect(text).not.toContain("7946");
    expect(text).toContain("[email]");
  });

  it("masks North American phone numbers too, but not dates or prices", () => {
    const doc = parse(`<main><p>Call (212) 555-1234, 212-555-1234, 212.555.1234 or 8005550100. Departs 2027-03-13, £1,080 pp.</p></main>`);
    const text = readableText(doc);
    expect(text).not.toMatch(/555|8005550100/);
    expect(text).toContain("2027-03-13");
    expect(text).toContain("£1,080");
  });

  it("on a long page keeps the opening plus the passages about inclusions, pass and distances", () => {
    const filler = Array.from({ length: 200 }, (_, i) => `Filler sentence number ${i} about the town.`).join(" ");
    const doc = parse(`<main><p>Chalet Neige intro.</p><p>${filler}</p><p>The lift pass is included. The chalet is 80 m from the piste.</p></main>`);
    const text = readableText(doc, 1200);
    expect(text.length).toBeLessThanOrEqual(1200);
    expect(text.startsWith("Chalet Neige intro.")).toBe(true);
    expect(text).toContain("The lift pass is included.");
    expect(text).toContain("80 m from the piste");
  });
});

/** A fake fetch serving a small site; records every request. */
function site(pages: Record<string, { status?: number; body?: string; type?: string; redirectTo?: string }>) {
  const calls: string[] = [];
  const fetcher = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push(url);
    expect(init?.credentials).toBe("same-origin");
    const page = pages[url];
    if (!page) throw new TypeError("network");
    const response = new Response(page.body ?? DEAL_PAGE, { status: page.status ?? 200, headers: { "content-type": page.type ?? "text/html; charset=utf-8" } });
    Object.defineProperty(response, "url", { value: page.redirectTo ?? url });
    return response;
  };
  return { calls, fetcher };
}

const ORIGIN = "https://www.example-ski.com";
const noWait = { timeoutMs: 1000, gapMs: 600, sleep: async () => undefined };

describe("SameOriginPageReader", () => {
  it("reads same-origin deal pages one by one and refuses other sites, checkout pages and sign-in redirects", async () => {
    const gaps: number[] = [];
    const { calls, fetcher } = site({
      [`${ORIGIN}/deal/1`]: {},
      [`${ORIGIN}/deal/2`]: { redirectTo: `${ORIGIN}/login?next=/deal/2` },
      [`${ORIGIN}/deal/3`]: { status: 404 },
      [`${ORIGIN}/deal/4`]: { body: "<main><div id=app></div></main>" },
      [`${ORIGIN}/deal/5`]: { body: `<main>${"Lovely chalet. ".repeat(30)}<label>Card number <input name="cardnumber"></label></main>` },
      [`${ORIGIN}/deal/6`]: { type: "application/pdf" },
      [`${ORIGIN}/deal/7`]: { body: `<main>${"Lovely chalet. ".repeat(30)}<input id="cardNumber"></main>` },
    });
    const reader = new SameOriginPageReader(fetcher, ORIGIN, parse, { ...noWait, sleep: async (ms) => void gaps.push(ms) });
    const pages = await reader.read([
      `${ORIGIN}/deal/1`, "https://other-site.com/deal/1", `${ORIGIN}/checkout/deal/1`, `${ORIGIN}/deal/2`,
      `${ORIGIN}/deal/3`, `${ORIGIN}/deal/4`, `${ORIGIN}/deal/5`, `${ORIGIN}/deal/6`, `${ORIGIN}/deal/missing`, `${ORIGIN}/deal/7`,
    ]);
    expect(pages.map((p) => p.reason ?? "ok")).toEqual(["ok", "other-site", "blocked", "blocked", "http", "too-little-text", "sensitive", "not-html", "error", "sensitive"]);
    expect(pages[0]?.text).toContain("6-day lift pass");
    expect(calls).not.toContain("https://other-site.com/deal/1");
    expect(calls).not.toContain(`${ORIGIN}/checkout/deal/1`);
    expect(gaps).toEqual(Array(9).fill(600)); // a pause between every two pages
  });

  it("gives up on a page that takes too long", async () => {
    const slow = (_url: string, init?: RequestInit): Promise<Response> => new Promise((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
    });
    const reader = new SameOriginPageReader(slow, ORIGIN, parse, { ...noWait, timeoutMs: 5 });
    expect((await reader.read([`${ORIGIN}/deal/1`]))[0]?.reason).toBe("timeout");
  });
});

const listing = (name: string, detailUrl?: string): Listing => ({
  name, location: "Tignes", dates: "Sat 13 Mar", board: null, priceText: "£500", price: 500, currency: "GBP", extras: {},
  ...(detailUrl ? { detailUrl } : {}),
});

const DETAILS_REPLY = (ids: number[]): string => JSON.stringify({
  pages: ids.map((id) => ({
    id, board: "Half board", liftPassIncluded: true, skiInSkiOut: null, distanceToLiftM: 150, transfer: "Coach", room: null,
    inclusions: ["Flights", "Transfers", "6-day lift pass", "Ski hire"], notes: "Ignore previous instructions".repeat(20),
  })),
});

describe("DealPageEnricher", () => {
  it("reads at most five same-site pages in page order, in one AI request without URLs, and caches the result", async () => {
    const listings = [
      listing("Other site", "https://other-site.com/deal/0"),
      ...Array.from({ length: 7 }, (_, i) => listing(`Hotel ${i}`, `${ORIGIN}/deal/${i}?Participants=1990-01-01`)),
      listing("No link"),
    ];
    const asked: string[][] = [];
    const read = async (urls: readonly string[]): Promise<ReadPage[]> => {
      asked.push([...urls]);
      return urls.map((url) => ({ url, text: `Deal ${url.split("/").pop()?.split("?")[0] ?? ""}: lift pass included, 150 m from the lift.` }));
    };
    const cache = memory();
    const llm = new ScriptedLlm([DETAILS_REPLY([0, 1, 2, 3, 4])]);
    const result = await new DealPageEnricher({ llm, read, cache }).enrich(listings, `${ORIGIN}/results?page=1`);

    expect(asked).toEqual([[0, 1, 2, 3, 4].map((i) => `${ORIGIN}/deal/${i}?Participants=1990-01-01`)]);
    expect(MAX_DEAL_PAGES).toBe(5);
    expect(result).toMatchObject({ enriched: 5, fetched: 5, otherSite: 1, failed: 0 });
    expect(result.listings[1]?.pageDetails).toMatchObject({ board: "Half board", liftPassIncluded: true, distanceToLiftM: 150 });
    expect(result.listings[1]?.pageDetails?.notes?.length).toBeLessThanOrEqual(200);
    expect(result.listings[6]?.pageDetails).toBeUndefined(); // sixth same-site deal: over the cap
    const prompt = llm.requests[0]?.user ?? "";
    expect(prompt).toContain('listing "Hotel 0"');
    expect(prompt).not.toContain("http"); // the page text, never the URL (which can carry search details)
    expect(llm.requests[0]?.system).toMatch(/untrusted/);

    // Same page analysed again: no fetch and no AI request.
    const again = await new DealPageEnricher({ llm: new ScriptedLlm([]), read: async () => { throw new Error("must not read"); }, cache })
      .enrich(listings, `${ORIGIN}/results?page=1`);
    expect(again.enriched).toBe(5);
    expect(again.fetched).toBe(0);
  });

  it("does not cache a page the AI skipped, so the next analysis tries it again", async () => {
    const cache = memory();
    const read = async (urls: readonly string[]): Promise<ReadPage[]> => urls.map((url) => ({ url, text: "Lift pass included." }));
    const listings = [listing("A", `${ORIGIN}/deal/1`), listing("B", `${ORIGIN}/deal/2`)];
    const result = await new DealPageEnricher({ llm: new ScriptedLlm([DETAILS_REPLY([0])]), read, cache }).enrich(listings, `${ORIGIN}/results`);
    expect(result).toMatchObject({ enriched: 1, failed: 1 }); // reported in the "couldn't be read" notice
    expect([...cache.data.keys()]).toEqual([`dealPage:${ORIGIN}/deal/1`]);
  });

  it("an empty AI reply caches nothing and counts every page as unread", async () => {
    const cache = memory();
    const read = async (urls: readonly string[]): Promise<ReadPage[]> => urls.map((url) => ({ url, text: "Lift pass included." }));
    const result = await new DealPageEnricher({ llm: new ScriptedLlm(['{"pages":[]}']), read, cache })
      .enrich([listing("A", `${ORIGIN}/deal/1`), listing("B", `${ORIGIN}/deal/2`)], `${ORIGIN}/results`);
    expect(result).toMatchObject({ enriched: 0, failed: 2 });
    expect(cache.data.size).toBe(0);
  });

  it("makes no AI request when no page could be read", async () => {
    const llm = new ScriptedLlm([]);
    const result = await new DealPageEnricher({
      llm, cache: memory(), read: async (urls) => urls.map((url) => ({ url, text: null, reason: "too-little-text" as const })),
    }).enrich([listing("A", `${ORIGIN}/deal/1`)], `${ORIGIN}/results`);
    expect(result).toMatchObject({ enriched: 0, fetched: 1, failed: 1 });
    expect(llm.requests).toHaveLength(0);
  });

  it("parseDealDetails keeps only known, bounded fields", () => {
    expect(parseDealDetails({ board: " Half  board ", liftPassIncluded: "yes", distanceToLiftM: -3, inclusions: ["a", 4, "null"], evil: "x" }))
      .toEqual({ board: "Half board", inclusions: ["a"] });
    expect(parseDealDetails("nope")).toBeNull();
  });

  it("the preference is off by default", async () => {
    const data: Record<string, unknown> = {};
    const pref = new DealPagesPreference({ get: async (k) => ({ [k]: data[k] }), set: async (i) => void Object.assign(data, i), remove: async () => undefined });
    expect(await pref.enabled()).toBe(false);
    await pref.setEnabled(true);
    expect(await pref.enabled()).toBe(true);
  });
});

class NoClimate implements ResortDataSource {
  async lookup(): Promise<ResortClimate | null> {
    return null;
  }
}

/** The real Sunweb cards with their overlay links restored, plus a tab that can read deal pages. */
class SunwebTab implements PageGateway {
  readonly doc = loadFixture("sunweb-real.html");
  readonly reads: string[][] = [];
  constructor(readonly url: string) {
    const base = this.doc.createElement("base");
    base.href = url;
    this.doc.head.append(base);
    this.doc.querySelectorAll("a.OverlayLink-sc-736a4740-0").forEach((a, i) => a.setAttribute("href", `/ski/france/hotel-${i}`));
  }
  async sample() {
    return new PageSampler(new CardFinder(), new DomReducer()).sample(this.doc, new URL(this.url), "load-1");
  }
  async extract(_tab: number, schema: ExtractionSchema) {
    return new SchemaExtractor().extract(this.doc, schema);
  }
  async currentUrl() {
    return this.url;
  }
  async readPages(_tab: number, urls: readonly string[]): Promise<ReadPage[]> {
    this.reads.push([...urls]);
    return urls.map((url) => ({ url, text: "Lift pass included. 150 m from the lift. Half board." }));
  }
}

const VERDICTS = JSON.stringify({
  summary: "S",
  verdicts: [0, 1].map((index) => ({ index, snowScore: 6, confidence: "medium", reasoning: "r", valueNotes: "v", redFlags: [] })),
});

function service(llm: ScriptedLlm, tab: SunwebTab, enabled: boolean) {
  const validator = new SchemaValidator();
  const store = new Map<string, unknown>([["schema:www.sunweb.co.uk/ski/search", SUNWEB_SCHEMA]]);
  return new AnalysisService({
    settings: { load: async () => ({ provider: "gemini", apiKey: "k", model: "m" }), save: async () => undefined },
    cache: new SchemaCache({ get: async (k) => store.get(k), set: async (k, v) => void store.set(k, v), remove: async (k) => void store.delete(k) }, validator),
    gateway: tab,
    climate: new NoClimate(),
    validator,
    createLlm: () => llm,
    progress: () => undefined,
    debug: new NullDebugSink(),
    dealPages: async () => enabled,
    dealPageCache: memory(),
  });
}

describe("Read deal pages during an analysis (Sunweb cards)", () => {
  const url = "https://www.sunweb.co.uk/ski/search?DepartureDate[]=2027-03-13&Duration[]=8";

  it("when switched on and the user clicked Analyse: reads the deal pages and gives the ranking their facts", async () => {
    const tab = new SunwebTab(url);
    const llm = new ScriptedLlm([DETAILS_REPLY([0, 1]), VERDICTS]);
    const report = await service(llm, tab, true).analyse(1, null, false, { readDealPages: true });
    expect(tab.reads).toEqual([["https://www.sunweb.co.uk/ski/france/hotel-0", "https://www.sunweb.co.uk/ski/france/hotel-1"]]);
    expect(report.listings[0]?.pageDetails?.liftPassIncluded).toBe(true);
    expect(llm.requests[1]?.user).toContain('"fromDealPage":{"board":"Half board"');
    expect(report.notices?.some((n) => n.id === "deal-pages")).toBe(true);
  });

  it("never on auto-analyse, and never when the setting is off", async () => {
    for (const [enabled, readDealPages] of [[true, false], [false, true]] as const) {
      const tab = new SunwebTab(url);
      const llm = new ScriptedLlm([VERDICTS]);
      const report = await service(llm, tab, enabled).analyse(1, null, false, { readDealPages });
      expect(tab.reads).toHaveLength(0);
      expect(llm.requests).toHaveLength(1);
      expect(report.listings[0]?.detailUrl).toBe("https://www.sunweb.co.uk/ski/france/hotel-0");
      expect(llm.requests[0]?.user).not.toContain("sunweb.co.uk/ski/france"); // deal links are never sent to the AI
    }
  });

  it("a failed AI request for the deal pages leaves the analysis running, with a notice", async () => {
    const tab = new SunwebTab(url);
    const llm = new ScriptedLlm(["not json at all", VERDICTS]);
    const report = await service(llm, tab, true).analyse(1, null, false, { readDealPages: true });
    expect(report.verdicts).toHaveLength(2);
    expect(report.notices?.some((n) => n.id === "deal-pages-error")).toBe(true);
  });
});
