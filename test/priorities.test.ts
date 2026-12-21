import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HolidayAnalyser } from "../src/analysis/analyser";
import { cleanNote, enabledInterests, INTEREST_CATEGORIES, MAX_ACTIVE_INTERESTS, MAX_NOTE_LENGTH } from "../src/compare/interests";
import { ALL_CATEGORIES, CATEGORIES, DEFAULT_WEIGHTS, guessedCategories, overallRating, ratingsFor } from "../src/compare/ratings";
import { DEFAULT_MESSAGES, englishTranslator } from "../src/i18n/english";
import { PreferencesRepository } from "../src/settings/preferences";
import { PrioritiesEditor } from "../src/ui/priorities";
import type { LlmProvider, LlmRequest } from "../src/llm/provider";
import type { AnalysisReport, Listing } from "../src/types";

class MemoryArea {
  data = new Map<string, unknown>();
  get(key: string): Promise<Record<string, unknown>> { return Promise.resolve(this.data.has(key) ? { [key]: this.data.get(key) } : {}); }
  set(items: Record<string, unknown>): Promise<void> { for (const [k, v] of Object.entries(items)) this.data.set(k, v); return Promise.resolve(); }
  remove(key: string): Promise<void> { this.data.delete(key); return Promise.resolve(); }
}

class Scripted implements LlmProvider {
  readonly id = "fake";
  readonly requests: LlmRequest[] = [];
  constructor(private readonly reply: string) {}
  complete(request: LlmRequest): Promise<string> { this.requests.push(request); return Promise.resolve(this.reply); }
}

const listing: Listing = { name: "A", location: null, dates: null, board: null, priceText: "£1", price: 1, currency: "GBP", extras: {} };
const climate = { lookup: () => Promise.resolve(null) };
const weights = (on: Record<string, number>) => ({ ...DEFAULT_WEIGHTS, ...on });

describe("priority categories", () => {
  it("start switched off, so the default rating set is unchanged", () => {
    expect(enabledInterests(DEFAULT_WEIGHTS)).toEqual([]);
    expect(ALL_CATEGORIES.length).toBe(CATEGORIES.length + INTEREST_CATEGORIES.length);
  });

  it("have unique ids, a label in the default locale, and a hint for the AI", () => {
    expect(new Set(INTEREST_CATEGORIES.map((c) => c.id)).size).toBe(INTEREST_CATEGORIES.length);
    for (const c of INTEREST_CATEGORIES) {
      expect(DEFAULT_MESSAGES[c.labelKey], c.id).toBeDefined();
      expect(c.aiHint.length).toBeGreaterThan(10);
    }
  });

  it("enables only those above Off, highest weight first, capped", () => {
    expect(enabledInterests(weights({ family: 1, food: 3, bars: 0 })).map((c) => c.id)).toEqual(["food", "family"]);
    const all = Object.fromEntries(INTEREST_CATEGORIES.map((c) => [c.id, 2]));
    expect(enabledInterests(weights(all))).toHaveLength(MAX_ACTIVE_INTERESTS);
  });

  it("cleans the free-text note", () => {
    expect(cleanNote("  two\n\tteens  \u0007 and  snow  ")).toBe("two teens and snow");
    expect(cleanNote("x".repeat(1000))).toHaveLength(MAX_NOTE_LENGTH);
  });

  it("are saved with the other preferences and repaired when bad", async () => {
    const repo = new PreferencesRepository(new MemoryArea());
    await repo.save({ ...(await repo.load()), weights: weights({ apres: 3 }), note: "  hello  \n" });
    const loaded = await repo.load();
    expect(loaded.weights["apres"]).toBe(3);
    expect(loaded.weights["family"]).toBe(0);
    expect(loaded.note).toBe("hello");
  });
});

describe("rating with priorities", () => {
  const report: AnalysisReport = {
    summary: "", month: null, notes: [], climate: [], listings: [listing],
    verdicts: [{ index: 0, snowScore: 10, confidence: "high", reasoning: "", valueNotes: "", redFlags: [],
      interests: { apres: { stars: 5, evidence: "listing" }, family: { stars: 1, evidence: "guess" } } }],
  };

  it("adds priority stars and remembers which were guesses", () => {
    expect(ratingsFor(report, 0)).toMatchObject({ snow: 5, apres: 5, family: 1 });
    expect([...guessedCategories(report, 0)]).toEqual(["family"]);
  });

  it("only counts priorities that are switched on in the overall", () => {
    const ratings = ratingsFor(report, 0);
    const core = { value: 0, altitude: 0, convenience: 0, inclusions: 0 };
    expect(overallRating(ratings, weights({ ...core }))).toBe(5); // priorities are Off: only snow counts
    expect(overallRating(ratings, weights({ ...core, family: 3 }))).toBe(3); // snow 5 and family 1, equal weight
    expect(overallRating(ratings, weights({ ...core, snow: 0, apres: 1, family: 1 }))).toBe(3);
  });
});

describe("analyser prompt", () => {
  const profile = (ids: string[], note = "") => ({ interests: INTEREST_CATEGORIES.filter((c) => ids.includes(c.id)), note, discipline: "both" as const, ability: "intermediate" as const });
  const run = async (llm: Scripted, p: ReturnType<typeof profile>): Promise<AnalysisReport> =>
    new HolidayAnalyser(llm, climate, () => undefined, englishTranslator(), p).analyse([listing], 3);

  it("names only the enabled priorities and the capped note", async () => {
    const llm = new Scripted(JSON.stringify({ summary: "s", verdicts: [] }));
    await run(llm, profile(["family", "food"], "two teens"));
    // The traveller's priorities are stable per run, so they live in the (cacheable) system prompt.
    const prompt = llm.requests[0]?.system ?? "";
    expect(prompt).toContain("- family:");
    expect(prompt).toContain("- food:");
    for (const other of INTEREST_CATEGORIES.filter((c) => !["family", "food"].includes(c.id))) expect(prompt).not.toContain(`- ${other.id}:`);
    expect(prompt).toContain('"two teens"');
    expect(prompt).toContain("guess");
  });

  it("adds nothing when no priorities or note are set", async () => {
    const llm = new Scripted(JSON.stringify({ summary: "s", verdicts: [] }));
    await run(llm, profile([]));
    expect(llm.requests[0]?.system).not.toContain("also cares about these priorities");
    expect(llm.requests[0]?.system).not.toContain("interests");
  });

  it("keeps the prompt bounded even with everything on and a huge note", async () => {
    const llm = new Scripted(JSON.stringify({ summary: "s", verdicts: [] }));
    await run(llm, profile([]));
    const base = llm.requests[0]?.system.length ?? 0;
    await run(llm, profile(INTEREST_CATEGORIES.slice(0, MAX_ACTIVE_INTERESTS).map((c) => c.id), cleanNote("n".repeat(5000))));
    expect((llm.requests[1]?.system.length ?? 0) - base).toBeLessThan(1800);
  });

  it("parses priority ratings, clamps stars, drops unrequested ids and treats unknown evidence as a guess", async () => {
    const llm = new Scripted(JSON.stringify({
      summary: "s",
      verdicts: [{ index: 0, snowScore: 6, confidence: "high", reasoning: "", valueNotes: "", redFlags: [],
        interests: { family: { stars: 9, evidence: "listing" }, food: { stars: 3, evidence: "???" }, bars: { stars: 4, evidence: "listing" } } }],
    }));
    const report = await run(llm, profile(["family", "food"]));
    expect(report.verdicts[0]?.interests).toEqual({ family: { stars: 5, evidence: "listing" }, food: { stars: 3, evidence: "guess" } });
  });

  it("asks the AI to answer in the chosen language", async () => {
    const llm = new Scripted(JSON.stringify({ summary: "s", verdicts: [] }));
    await run(llm, profile([]));
    expect(llm.requests[0]?.system).toContain("English (United Kingdom)");
  });
});

describe("PrioritiesEditor", () => {
  it("shows a row per category, reads weights back, and reports changes", () => {
    const host = document.createElement("div");
    const editor = new PrioritiesEditor(document, englishTranslator(), ALL_CATEGORIES.slice(CATEGORIES.length), { showSource: false, withNote: true });
    editor.mount(host, weights({ food: 3 }), "hi");
    expect(host.querySelectorAll("select")).toHaveLength(INTEREST_CATEGORIES.length);
    expect(editor.readWeights()["food"]).toBe(3);
    expect(editor.readNote()).toBe("hi");
    let changes = 0;
    editor.onChange(() => changes++);
    const select = host.querySelector("select");
    select?.dispatchEvent(new Event("change"));
    expect(changes).toBe(1);
  });
});

describe("pages", () => {
  it("the side panel has quick access to priorities", () => {
    const html = readFileSync("static/sidepanel.html", "utf8");
    expect(html).toContain('id="priorities-body"');
  });
});
