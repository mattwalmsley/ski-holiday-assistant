import { describe, expect, it } from "vitest";
import { AnalysisService, BlockedPageError, LearnFailedError, StaleRunError, type PageGateway } from "../src/background/service";
import type { ResortDataSource } from "../src/climate/openMeteo";
import { PageGuard } from "../src/context/pageGuard";
import { SearchContextParser, parseDate } from "../src/context/searchContext";
import { PersistentDebugSink, NullDebugSink, clipLongStrings, type DebugSink } from "../src/debug";
import { CardFinder } from "../src/dom/cardFinder";
import { CardWatcher, type Timer } from "../src/dom/cardWatcher";
import { PageSampler, sensitiveFields } from "../src/dom/pageSampler";
import { DomReducer } from "../src/dom/reducer";
import { MeteredLlm, UsageLimitError, UsageMeter } from "../src/llm/usage";
import type { LlmProvider, LlmRequest } from "../src/llm/provider";
import { SchemaCache } from "../src/schema/cache";
import { SchemaExtractor } from "../src/schema/extractor";
import { PriceTermsClassifier, type TermsInput } from "../src/schema/priceTerms";
import { SchemaValidator } from "../src/schema/validator";
import type { StorageAreaLike } from "../src/settings/repository";
import type { ExtractionSchema, ResortClimate } from "../src/types";
import { ScriptedLlm, loadFixture } from "./helpers";
import { SUNWEB_SCHEMA } from "./realPages.test";

const parser = new SearchContextParser();

describe("SearchContextParser", () => {
  it("reads a Sunweb search: departure range, duration in days, participants by birthdate, paging", () => {
    const url = "https://www.sunweb.co.uk/ski/search?DepartureDate%5B%5D=2027-03-01&DepartureDate%5B%5D=2027-03-31"
      + "&Duration%5B%5D=8&Participants%5B0%5D%5B%5D=1990-04-02&Participants%5B0%5D%5B%5D=1992-11-20"
      + "&Participants%5B0%5D%5B%5D=2018-06-01&limit=10&offset=";
    const ctx = parser.parse(url);
    expect(ctx).toMatchObject({
      departureFrom: "2027-03-01", departureTo: "2027-03-31", month: 3, nights: 7, adults: 2, children: 1,
      paging: { kind: "offset", limit: 10, offset: 0 },
    });
    // Birthdates are only used to count adults and children; they never appear in the result.
    expect(JSON.stringify(ctx)).not.toContain("1990");
    expect(parser.nextPageUrl(url)).toContain("offset=10");
    expect(parser.nextPageUrl(parser.nextPageUrl(url) ?? "")).toContain("offset=20");
  });

  it("also works with unencoded brackets and generic parameter names", () => {
    expect(parser.parse("https://x.example/s?DepartureDate[]=2027-01-16&Duration[]=15")).toMatchObject({ month: 1, nights: 14 });
    expect(parser.parse("https://x.example/s?checkin=14/02/2027&nights=7&adults=4&children=2&page=3")).toMatchObject({
      departureFrom: "2027-02-14", month: 2, nights: 7, adults: 4, children: 2, paging: { kind: "page", page: 3 },
    });
    expect(parser.nextPageUrl("https://x.example/s?page=3")).toBe("https://x.example/s?page=4");
  });

  it("returns nothing for URLs without a search and ignores nonsense", () => {
    const empty = parser.parse("https://www.igluski.com/ski-holidays");
    expect(empty).toMatchObject({ month: null, nights: null, adults: null, paging: null });
    expect(parser.parse("not a url").month).toBeNull();
    expect(parser.parse("https://x.example/?date=2027-02-31&nights=abc").month).toBeNull();
    expect(parseDate("2027-02-29")).toBeNull();
    expect(parser.nextPageUrl("https://x.example/s")).toBeNull();
  });
});

describe("PageGuard", () => {
  const guard = new PageGuard();
  it.each([
    "https://www.sunweb.co.uk/ski/search?Duration[]=8",
    "https://www.igluski.com/ski-holidays",
    "https://www.crystalski.co.uk/ski-holidays/austria/st-anton/",
    "https://www.example.com/booking-conditions-explained-blog",
  ])("allows results pages: %s", (url) => expect(guard.checkUrl(url)).toBeNull());

  it.each([
    ["https://www.sunweb.co.uk/checkout/step-1", "checkout"],
    ["https://www.example.com/booking/passengers", "checkout"],
    ["https://www.example.com/basket", "checkout"],
    ["https://www.example.com/my-account/bookings", "account"],
    ["https://www.example.com/login?next=/", "account"],
    ["https://secure.example.com/anything", "checkout"],
    ["chrome://extensions", "not-web"],
  ])("blocks %s", (url, reason) => expect(guard.checkUrl(url)).toBe(reason));

  it("spots payment fields and visible password boxes, but not a hidden header login", () => {
    const page = (html: string): Document => new DOMParser().parseFromString(html, "text/html");
    expect(sensitiveFields(page('<input autocomplete="cc-number">'))).toBe("payment");
    expect(sensitiveFields(page('<form><input type="password"></form>'))).toBe("password");
    expect(sensitiveFields(page('<div hidden><input type="password"></div>'))).toBeNull();
    expect(sensitiveFields(loadFixture("sunweb-real.html"))).toBeNull();
  });
});

describe("PriceTermsClassifier", () => {
  const classify = (over: Partial<TermsInput>): ReturnType<PriceTermsClassifier["classify"]> => new PriceTermsClassifier().classify({
    price: 2400, currency: "GBP", priceText: "£2,400", priceContext: "", cardText: "", board: null, dates: null, extras: {}, ...over,
  });

  it("reads a total price and splits it per person", () => {
    expect(classify({ priceContext: "Total price for 4 people £2,400" })).toMatchObject({ basis: "total", partySize: 4, total: 2400, perPerson: 600 });
  });

  it("knows flights are excluded and board types in other words", () => {
    expect(classify({ cardText: "Accommodation only. Half-board available" })).toMatchObject({ flightsIncluded: false, board: "half-board" });
    expect(classify({ board: "Catered chalet" }).board).toBe("catered-chalet");
    expect(classify({ board: "Bed & Breakfast" }).board).toBe("bed-and-breakfast");
  });

  it("leaves unknowns null instead of guessing", () => {
    expect(classify({})).toEqual({
      basis: "unknown", currency: "GBP", partySize: null, perPerson: null, total: null,
      flightsIncluded: null, liftPassIncluded: null, board: null, nights: null,
    });
  });

  it("fills party size and nights from the search when the card doesn't say", () => {
    const c = new PriceTermsClassifier();
    const terms = c.classify({ price: 500, currency: "EUR", priceText: "€500 p.p.", priceContext: "", cardText: "", board: null, dates: null, extras: {} });
    const ctx = parser.parse("https://x.example/s?adults=3&nights=6&checkin=2027-01-09");
    expect(c.withSearch(terms, 500, ctx)).toMatchObject({ basis: "per-person", partySize: 3, nights: 6, perPerson: 500, total: 1500 });
  });
});

// ---- Service-level behaviour, on the real Sunweb cards ----

class MemoryArea implements StorageAreaLike {
  readonly data = new Map<string, unknown>();
  async get(key: string): Promise<Record<string, unknown>> {
    return this.data.has(key) ? { [key]: this.data.get(key) } : {};
  }
  async set(items: Record<string, unknown>): Promise<void> {
    for (const [k, v] of Object.entries(items)) this.data.set(k, v);
  }
  async remove(key: string): Promise<void> {
    this.data.delete(key);
  }
}

class NoClimate implements ResortDataSource {
  async lookup(): Promise<ResortClimate | null> {
    return null;
  }
}

/** A "tab" on the real Sunweb cards whose URL (and page load) the test controls. */
class SunwebTab implements PageGateway {
  url: string;
  loadId = "load-1";
  watched: number | null = null;
  /** Called after each extract, to simulate the user navigating mid-run. */
  afterExtract: () => void = () => undefined;
  constructor(url: string, private readonly doc: Document = loadFixture("sunweb-real.html")) {
    this.url = url;
  }
  async sample() {
    return new PageSampler(new CardFinder(), new DomReducer()).sample(this.doc, new URL(this.url), this.loadId);
  }
  async extract(_tab: number, schema: ExtractionSchema) {
    const result = new SchemaExtractor().extract(this.doc, schema);
    this.afterExtract();
    return result;
  }
  async currentUrl() {
    return this.url;
  }
  async watch(_tab: number, _schema: ExtractionSchema, known: number) {
    this.watched = known;
  }
}

const VERDICTS = JSON.stringify({
  summary: "S",
  verdicts: [0, 1].map((index) => ({ index, snowScore: 6, confidence: "medium", reasoning: "r", valueNotes: "v", redFlags: [] })),
});
const search = (date: string, duration: number): string =>
  `https://www.sunweb.co.uk/ski/search?DepartureDate[]=${date}&Duration[]=${duration}&Participants[0][]=1990-01-01&Participants[0][]=1991-01-01&limit=10&offset=0`;

function service(llm: LlmProvider, gateway: PageGateway, store: Map<string, unknown>, opts: { usage?: UsageMeter; debug?: DebugSink } = {}) {
  const validator = new SchemaValidator();
  return new AnalysisService({
    settings: { load: async () => ({ provider: "gemini", apiKey: "AIzaSyTESTKEY000000000000000000000000000", model: "m" }), save: async () => undefined },
    cache: new SchemaCache({ get: async (k) => store.get(k), set: async (k, v) => void store.set(k, v), remove: async (k) => void store.delete(k) }, validator),
    gateway,
    climate: new NoClimate(),
    validator,
    createLlm: () => llm,
    progress: () => undefined,
    debug: opts.debug ?? new NullDebugSink(),
    ...(opts.usage ? { usage: opts.usage } : {}),
  });
}

describe("three Sunweb searches without manual re-learning (fixture-level)", () => {
  it("learns on the first search, reuses the layout on the next two, and takes each month from the URL", async () => {
    const store = new Map<string, unknown>();
    const searches = [search("2027-01-16", 8), search("2027-03-13", 8), search("2027-04-03", 15)];

    const first = new ScriptedLlm([JSON.stringify(SUNWEB_SCHEMA), VERDICTS]);
    const tab = new SunwebTab(searches[0] ?? "");
    const r1 = await service(first, tab, store).analyse(1, null, false);
    expect(first.requests).toHaveLength(2); // one learning call, one rating call
    expect(r1.month).toBe(1); // from the URL, although the cards say March
    expect(r1.notices?.[0]?.id).toBe("month-from-search");
    expect(tab.watched).toBe(2);

    for (const [url, month] of [[searches[1], 3], [searches[2], 4]] as const) {
      const llm = new ScriptedLlm([VERDICTS]);
      const next = new SunwebTab(url ?? "");
      next.loadId = `load-${month}`;
      const report = await service(llm, next, store).analyse(1, null, false);
      expect(llm.requests).toHaveLength(1); // rating only: no re-learning
      expect(report.month).toBe(month);
      expect(report.listings).toHaveLength(2);
      // Card text says "8 days" (7 nights); the URL's duration only fills in when the card is silent.
      expect(report.listings[0]?.terms?.nights).toBe(7);
      expect(llm.requests[0]?.user).toContain('"priceTerms":{"basis":"per-person"');
    }
  });

  it("a month picked by the user still wins over the URL", async () => {
    const llm = new ScriptedLlm([JSON.stringify(SUNWEB_SCHEMA), VERDICTS]);
    const report = await service(llm, new SunwebTab(search("2027-01-16", 8)), new Map()).analyse(1, 2, false);
    expect(report.month).toBe(2);
    expect(report.notices?.some((n) => n.id === "month-from-search")).toBe(false);
  });
});

describe("auto-analyse safety in the service", () => {
  it("never samples-and-sends on checkout or account URLs", async () => {
    const llm = new ScriptedLlm([]);
    const tab = new SunwebTab("https://www.sunweb.co.uk/booking/passengers?x=1");
    await expect(service(llm, tab, new Map()).analyse(1, null, false)).rejects.toBeInstanceOf(BlockedPageError);
    expect(llm.requests).toHaveLength(0);
  });

  it("refuses a results page that shows a payment form", async () => {
    const doc = loadFixture("sunweb-real.html");
    doc.body.insertAdjacentHTML("beforeend", '<form><input autocomplete="cc-number"></form>');
    const llm = new ScriptedLlm([]);
    await expect(service(llm, new SunwebTab(search("2027-03-13", 8), doc), new Map()).analyse(1, null, false)).rejects.toBeInstanceOf(BlockedPageError);
    expect(llm.requests).toHaveLength(0);
  });

  it("drops the run before rating if the user moved to another page or site", async () => {
    const store = new Map<string, unknown>([["schema:www.sunweb.co.uk/ski/search", SUNWEB_SCHEMA]]);
    const llm = new ScriptedLlm([VERDICTS]);
    const tab = new SunwebTab(search("2027-03-13", 8));
    let extracts = 0;
    tab.afterExtract = () => {
      if (++extracts === 2) tab.url = "https://www.crystalski.co.uk/ski-holidays/";
    };
    await expect(service(llm, tab, store).analyse(1, null, false)).rejects.toBeInstanceOf(StaleRunError);
    expect(llm.requests).toHaveLength(0); // no AI call spent on a page the user has left
  });

  it("caps AI requests per session and counts them for the meter", async () => {
    const usage = new UsageMeter(new MemoryArea(), 2);
    const store = new Map<string, unknown>();
    const llm = new ScriptedLlm([JSON.stringify(SUNWEB_SCHEMA), VERDICTS, VERDICTS]);
    await service(llm, new SunwebTab(search("2027-03-13", 8)), store, { usage }).analyse(1, null, false);
    expect((await usage.snapshot()).calls).toBe(2);
    expect((await usage.snapshot()).inputTokens).toBeGreaterThan(100);
    await expect(service(llm, new SunwebTab(search("2027-03-13", 8)), store, { usage }).analyse(1, null, false)).rejects.toThrow(/2 AI requests/);
    expect(llm.requests).toHaveLength(2);
    await usage.reset();
    expect((await usage.snapshot()).calls).toBe(0);
  });

  it("MeteredLlm counts failed requests too and blocks at the limit", async () => {
    const meter = new UsageMeter(new MemoryArea(), 1);
    const failing: LlmProvider = { id: "x", complete: async () => { throw new Error("boom"); } };
    const llm = new MeteredLlm(failing, meter, (n) => `limit ${n}`);
    const req: LlmRequest = { system: "s", user: "u", json: true };
    await expect(llm.complete(req)).rejects.toThrow("boom");
    await expect(llm.complete(req)).rejects.toBeInstanceOf(UsageLimitError);
  });
});

describe("re-learn at most once per page load", () => {
  const broken = { card: "[data-qa=\"gone\"]", fields: { name: { selector: "h3" }, price: { selector: ".p" } } };
  const badReply = JSON.stringify(broken);

  it("re-learns once, and on the same page load refuses to spend more, with the reason", async () => {
    const store = new Map<string, unknown>([["schema:www.sunweb.co.uk/ski/search", broken]]);
    const tab = new SunwebTab(search("2027-03-13", 8));
    const llm = new ScriptedLlm([badReply, badReply]);
    const svc = service(llm, tab, store);
    const err = await svc.analyse(1, null, false).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LearnFailedError);
    expect((err as Error).message).toMatch(/matched 0 elements.*download the report/);
    expect(llm.requests).toHaveLength(2); // the two discovery attempts

    await expect(svc.analyse(1, null, false)).rejects.toThrow(/already learned once on this page load/);
    expect(llm.requests).toHaveLength(2); // nothing more spent

    tab.loadId = "load-2"; // the user reloaded the page
    const retry = new ScriptedLlm([JSON.stringify(SUNWEB_SCHEMA), VERDICTS]);
    const svc2 = service(retry, tab, store);
    await expect(svc2.analyse(1, null, false)).resolves.toMatchObject({ month: 3 });
  });

  it("the explicit Re-learn button is still allowed on the same load", async () => {
    const store = new Map<string, unknown>();
    const tab = new SunwebTab(search("2027-03-13", 8));
    const llm = new ScriptedLlm([JSON.stringify(SUNWEB_SCHEMA), VERDICTS, JSON.stringify(SUNWEB_SCHEMA), VERDICTS]);
    const svc = service(llm, tab, store);
    await svc.analyse(1, null, false);
    await expect(svc.analyse(1, null, true)).resolves.toBeDefined();
    expect(llm.requests).toHaveLength(4);
  });
});

describe("CardWatcher (lazy load / infinite scroll)", () => {
  class ManualTimer implements Timer {
    jobs = new Map<number, () => void>();
    private n = 0;
    set(fn: () => void): unknown {
      this.jobs.set(++this.n, fn);
      return this.n;
    }
    clear(handle: unknown): void {
      this.jobs.delete(handle as number);
    }
    runAll(): void {
      const jobs = [...this.jobs.values()];
      this.jobs.clear();
      jobs.forEach((j) => j());
    }
  }

  it("reports only growth, debounced, and never acts by itself", () => {
    const doc = loadFixture("sunweb-real.html");
    const timer = new ManualTimer();
    let mutate: () => void = () => undefined;
    const seen: number[] = [];
    const watcher = new CardWatcher(doc.body, SUNWEB_SCHEMA.card, 2, (n) => seen.push(n), timer, { debounceMs: 10, maxLifetimeMs: 1e9 },
      (cb) => { mutate = cb; return { observe: () => undefined, disconnect: () => undefined }; });
    watcher.start();
    const results = doc.querySelector(".results");
    const card = doc.querySelector('[data-qa="product-card"]');
    if (!results || !card) throw new Error("fixture changed");
    results.append(card.cloneNode(true), card.cloneNode(true));
    mutate();
    mutate(); // two mutations, one check
    const expiry = [...timer.jobs.keys()][0];
    timer.jobs.delete(expiry ?? -1); // keep the lifetime job out of runAll
    timer.runAll();
    expect(seen).toEqual([4]);
    mutate();
    timer.runAll();
    expect(seen).toEqual([4]); // no growth, no report
  });
});

describe("debug report has no API keys", () => {
  it("redacts key-shaped strings, key query parameters and key fields", () => {
    expect(clipLongStrings("error", "GET https://generativelanguage.googleapis.com/v1beta/x?key=AIzaSyABCDEFGHIJKLMNOPQRSTUVWXYZ0123456 failed")).not.toContain("AIza");
    expect(clipLongStrings("error", "Incorrect API key provided: sk-proj-abcdefghijklmnopqrstuvwxyz")).toBe("Incorrect API key provided: [redacted]");
    expect(clipLongStrings("apiKey", "anything")).toBe("[redacted]");
    expect(clipLongStrings("key", "schema:www.sunweb.co.uk/ski/search")).toBe("schema:www.sunweb.co.uk/ski/search");
  });

  it("a full learn + analyse run's report contains neither the key nor participant birthdates", async () => {
    const area = new Map<string, unknown>();
    const debug = new PersistentDebugSink({ get: async (k) => area.get(k), set: async (k, v) => void area.set(k, v), remove: async (k) => void area.delete(k) });
    const leaky: LlmProvider = {
      id: "leaky",
      complete: async (req) => {
        if (req.user.includes("CSS-selector") || req.user.includes("listing cards")) return JSON.stringify(SUNWEB_SCHEMA);
        throw new Error("400 from https://generativelanguage.googleapis.com/v1beta/models/m:generateContent?key=AIzaSyTESTKEY000000000000000000000000000");
      },
    };
    await service(leaky, new SunwebTab(search("2027-03-13", 8)), new Map(), { debug }).analyse(1, null, false).catch(() => undefined);
    const report = await debug.buildReport({ extensionVersion: "test" });
    expect(report).toContain("discovery-reply");
    expect(report).not.toMatch(/AIzaSy|apiKey|sk-/);
    expect(report).not.toContain("1990-01-01");
  });
});
