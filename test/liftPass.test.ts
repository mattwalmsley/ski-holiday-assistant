import { describe, expect, it } from "vitest";
import { HolidayAnalyser } from "../src/analysis/analyser";
import type { ResortDataSource } from "../src/climate/openMeteo";
import { englishTranslator } from "../src/i18n/english";
import { LocaleFormat } from "../src/i18n/format";
import {
  parseAiLiftPass, priceWithPass, resolveLiftPass, siteLiftPassRule, withSiteLiftPass, type LiftPassInfo,
} from "../src/pass/liftPass";
import { DEFAULT_WEIGHTS } from "../src/compare/ratings";
import { buildComparison } from "../src/pinned/compare";
import { PinnedStore, pinFromListing, type PinnedDeal } from "../src/pinned/pinned";
import { PriceTermsClassifier, type PriceTerms } from "../src/schema/priceTerms";
import type { AnalysisReport, Listing } from "../src/types";
import { LiftPassView, liftPassLabel } from "../src/ui/liftPassView";
import { ScriptedLlm } from "./helpers";

const terms = (over: Partial<PriceTerms> = {}): PriceTerms => ({
  basis: "per-person", currency: "GBP", partySize: 2, perPerson: 800, total: 1600,
  flightsIncluded: true, liftPassIncluded: null, board: "half-board", nights: 7, ...over,
});
const classify = (cardText: string): boolean | null => new PriceTermsClassifier().classify({
  price: 800, currency: "GBP", priceText: "£800pp", priceContext: "", cardText, board: null, dates: null, extras: {},
}).liftPassIncluded;

describe("lift pass from page text", () => {
  it.each([
    "Accommodation + lift pass + ski equipment included",
    "Price includes your 6-day lift pass",
    "Ski pass included",
    "Forfait inclus",
    "inkl. Skipass",
  ])("reads %j as included", (text) => expect(classify(text)).toBe(true));

  it.each([
    "Lift pass not included",
    "Excludes lift pass",
    "Lift passes are extra",
    "Add a lift pass at checkout",
    "Lift pass can be added",
    "ohne Skipass",
    "forfait non inclus",
  ])("reads %j as not included", (text) => expect(classify(text)).toBe(false));

  it("leaves it unknown when the card says nothing", () => {
    expect(classify("Chalet Alpina, half board, flights from Gatwick")).toBeNull();
  });
});

describe("site rules", () => {
  it("knows Sunweb includes the pass and Iglu / Crystal don't", () => {
    expect(siteLiftPassRule("www.sunweb.co.uk")).toBe(true);
    expect(siteLiftPassRule("sunweb.nl")).toBe(true);
    expect(siteLiftPassRule("www.igluski.com")).toBe(false);
    expect(siteLiftPassRule("www.crystalski.co.uk")).toBe(false);
    expect(siteLiftPassRule("www.notsunweb.example")).toBeNull();
  });

  it("only fills a silent card, and marks the source as the site", () => {
    expect(withSiteLiftPass(terms(), "www.crystalski.co.uk")).toMatchObject({ liftPassIncluded: false, liftPassSource: "site" });
    // The page said so: the site rule must not override it.
    expect(withSiteLiftPass(terms({ liftPassIncluded: true }), "www.crystalski.co.uk")).toEqual(terms({ liftPassIncluded: true }));
  });
});

describe("resolveLiftPass", () => {
  const ai = { included: false, perPerson: 310, days: 6, currency: "GBP" };

  it("lets a page fact beat the AI, keeping the AI's estimate when not included", () => {
    expect(resolveLiftPass(terms({ liftPassIncluded: true }), ai)).toEqual({ status: "included", source: "page" });
    expect(resolveLiftPass(terms({ liftPassIncluded: false, liftPassSource: "site" }), { ...ai, included: true }))
      .toEqual({ status: "not-included", source: "site", estimate: { perPerson: 310, currency: "GBP", days: 6 } });
  });

  it("uses the AI only when the facts are silent, and stays unknown without either", () => {
    expect(resolveLiftPass(terms(), ai)).toMatchObject({ status: "not-included", source: "ai" });
    expect(resolveLiftPass(terms(), null)).toEqual({ status: "unknown", source: null });
    expect(resolveLiftPass(undefined, null)).toEqual({ status: "unknown", source: null });
  });

  it("drops an estimate in another currency, and defaults the days from the nights", () => {
    expect(resolveLiftPass(terms(), { ...ai, currency: "EUR" }).estimate).toBeUndefined();
    expect(resolveLiftPass(terms({ nights: 4 }), { ...ai, days: null }).estimate?.days).toBe(3);
  });
});

describe("parseAiLiftPass", () => {
  it("parses the reply and rejects nonsense prices", () => {
    expect(parseAiLiftPass({ included: "no", adultPassPrice: 312.4, passDays: 6, currency: "gbp" }))
      .toEqual({ included: false, perPerson: 312, days: 6, currency: "GBP" });
    expect(parseAiLiftPass({ included: "unknown", adultPassPrice: 31200, passDays: 90, currency: "pounds" }))
      .toEqual({ included: null, perPerson: null, days: null, currency: null });
    expect(parseAiLiftPass("yes")).toBeNull();
  });
});

describe("priceWithPass", () => {
  const notIncluded: LiftPassInfo = { status: "not-included", source: "site", estimate: { perPerson: 300, currency: "GBP", days: 6 } };

  it("adds the estimate per person and for the whole party", () => {
    expect(priceWithPass(terms(), notIncluded)).toEqual({ perPerson: 1100, total: 2200, estimated: true });
  });

  it("is the plain price when included, and null without an estimate or a per-person price", () => {
    expect(priceWithPass(terms(), { status: "included", source: "page" })).toEqual({ perPerson: 800, total: 1600, estimated: false });
    expect(priceWithPass(terms(), { status: "not-included", source: "site" })).toBeNull();
    expect(priceWithPass(terms({ perPerson: null }), notIncluded)).toBeNull();
    expect(priceWithPass(terms({ currency: "EUR" }), notIncluded)).toBeNull();
  });
});

const listing = (over: Partial<Listing> = {}): Listing => ({
  name: "Hotel Alpina", location: "Tignes, France", dates: null, board: "Half board", priceText: "£800pp",
  price: 800, currency: "GBP", extras: {}, terms: terms(), ...over,
});
const noClimate: ResortDataSource = { lookup: async () => null };

describe("HolidayAnalyser and the lift pass", () => {
  const reply = (liftPass: unknown): string => JSON.stringify({
    summary: "ok",
    verdicts: [{ index: 0, snowScore: 7, confidence: "medium", reasoning: "r", valueNotes: "v", redFlags: [], liftPass }],
  });

  it("asks for the liftPass object and attaches the resolved view to the verdict", async () => {
    const llm = new ScriptedLlm([reply({ included: "no", adultPassPrice: 330, passDays: 6, currency: "GBP" })]);
    const report = await new HolidayAnalyser(llm, noClimate).analyse([listing()], null);
    expect(llm.requests[0]?.system).toContain("\"liftPass\"");
    expect(report.verdicts[0]?.liftPass).toEqual({ status: "not-included", source: "ai", estimate: { perPerson: 330, currency: "GBP", days: 6 } });
  });

  it("keeps the page fact when the AI disagrees, and degrades to unknown when the AI says nothing", async () => {
    const llm = new ScriptedLlm([reply({ included: "no", adultPassPrice: 330 }), reply(undefined)]);
    const facts = await new HolidayAnalyser(llm, noClimate).analyse([listing({ terms: terms({ liftPassIncluded: true }) })], null);
    expect(facts.verdicts[0]?.liftPass).toEqual({ status: "included", source: "page" });
    const silent = await new HolidayAnalyser(llm, noClimate).analyse([listing()], null);
    expect(silent.verdicts[0]?.liftPass).toEqual({ status: "unknown", source: null });
  });
});

describe("LiftPassView", () => {
  const tr = englishTranslator();
  const view = new LiftPassView(document, tr, new LocaleFormat(tr));

  it("shows a scraped fact as a solid chip with no estimate", () => {
    const node = view.render(listing({ terms: terms({ liftPassIncluded: true }) }), undefined);
    expect(node.textContent).toContain("Ski pass included");
    expect(node.textContent).toContain("says the listing");
    expect(node.querySelector(".pass-ai, .pass-est")).toBeNull();
  });

  it("labels an AI estimate and the total with the pass", () => {
    const node = view.render(listing({ terms: terms({ liftPassIncluded: false, liftPassSource: "site" }) }), {
      index: 0, snowScore: 7, confidence: "medium", reasoning: "", valueNotes: "", redFlags: [],
      liftPass: { status: "not-included", source: "site", estimate: { perPerson: 300, currency: "GBP", days: 6 } },
    });
    expect(node.querySelector(".pass-chip")?.textContent).toBe("Ski pass not included");
    expect(node.querySelector(".pass-chip svg")?.getAttribute("aria-hidden")).toBe("true"); // icon, not a text glyph
    expect(node.textContent).toContain("site's standard package");
    const est = [...node.querySelectorAll(".pass-est")].map((n) => n.textContent);
    expect(est[0]).toBe("AI estimate: pass ≈ £300 pp, 6 days");
    expect(est[1]).toBe("≈ £1,100 pp with pass (£2,200 in total)");
  });

  it("dashes the chip when only the AI judged inclusion", () => {
    const node = view.render(listing(), {
      index: 0, snowScore: 7, confidence: "medium", reasoning: "", valueNotes: "", redFlags: [], liftPass: { status: "included", source: "ai" },
    });
    expect(node.querySelector(".pass-chip.pass-ai")).not.toBeNull();
  });
});

describe("pinned deals and compare", () => {
  const report = (l: Listing): AnalysisReport => ({
    summary: "", climate: [], listings: [l], month: null, notes: [],
    verdicts: [{
      index: 0, snowScore: 7, confidence: "medium", reasoning: "", valueNotes: "", redFlags: [],
      liftPass: { status: "not-included", source: "site", estimate: { perPerson: 300, currency: "GBP", days: 6 } },
    }],
  });
  const weights = { snow: 3, value: 2, altitude: 1, convenience: 1, inclusions: 1 };

  it("snapshots the pass and the price with pass, and survives a storage round trip", async () => {
    const crystal = pinFromListing(report(listing({ terms: terms({ liftPassIncluded: false, liftPassSource: "site" }) })), 0, "https://www.crystalski.co.uk/s", weights);
    expect(crystal).toMatchObject({ withPassPerPerson: 1100, withPassEstimated: true, liftPass: { status: "not-included" } });
    let stored: Record<string, unknown> = {};
    const store = new PinnedStore({
      get: async () => stored, set: async (items: Record<string, unknown>) => { stored = { ...stored, ...items }; }, remove: async () => { stored = {}; },
    });
    await store.add(crystal as PinnedDeal);
    expect((await store.all())[0]).toMatchObject({ withPassPerPerson: 1100, liftPass: crystal?.liftPass });
  });

  it("adds a ski pass row and ranks the price with pass, flagging the estimate", () => {
    const tr = englishTranslator();
    const fmt = new LocaleFormat(tr);
    const base = { site: "s", pageUrl: "https://s", location: null, dates: null, priceText: null, currency: "GBP", ratings: {}, overall: null, snowScore: null, pinnedAt: "2026-12-21T00:00:00Z" };
    const sunweb: PinnedDeal = { ...base, id: "a", name: "Sunweb", price: 1000, liftPass: { status: "included", source: "site" }, withPassPerPerson: 1000, withPassEstimated: false };
    const crystal: PinnedDeal = { ...base, id: "b", name: "Crystal", price: 800, liftPass: { status: "not-included", source: "site" }, withPassPerPerson: 1100, withPassEstimated: true };
    const rows = buildComparison([sunweb, crystal], { find: () => undefined }, DEFAULT_WEIGHTS, {
      pass: (p) => (p.liftPass ? liftPassLabel(p.liftPass, tr) : null), money: (v, c) => fmt.money(v, c),
    });
    expect(rows.find((r) => r.id === "pass")?.cells.map((c) => c.text)).toEqual(["Ski pass included", "Ski pass not included"]);
    const withPass = rows.find((r) => r.id === "withPass");
    expect(withPass?.cells).toEqual([{ text: "£1,000" }, { text: "£1,100", estimate: true }]);
    expect([...(withPass?.best ?? [])]).toEqual([0]);
    // The plain price still ranks the cheaper headline price best; the pass row is what changes the picture.
    expect([...(rows.find((r) => r.id === "price")?.best ?? [])]).toEqual([1]);
  });
});
