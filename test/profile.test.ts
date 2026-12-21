import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HolidayAnalyser } from "../src/analysis/analyser";
import { INTEREST_CATEGORIES } from "../src/compare/interests";
import {
  ABILITIES, DISCIPLINES, PRESETS, detectConflicts, findPreset, matchingPreset, migratePresetId, explainRanking, failedFilter, passingIndexes, presetWeights, slopeAccessGuidance, boardRank, NO_FILTERS,
} from "../src/compare/profile";
import { DEFAULT_WEIGHTS } from "../src/compare/ratings";
import { parseSuggestion, SettingsSuggester } from "../src/compare/suggest";
import { DEFAULT_MESSAGES, englishTranslator } from "../src/i18n/english";
import type { LlmProvider, LlmRequest } from "../src/llm/provider";
import { DEFAULT_PREFERENCES, PreferencesRepository } from "../src/settings/preferences";
import type { AnalysisReport, Listing } from "../src/types";
import { ICONS } from "../src/ui/icons";
import { ProfileEditor } from "../src/ui/profileEditor";

class Scripted implements LlmProvider {
  readonly id = "fake";
  readonly requests: LlmRequest[] = [];
  constructor(private readonly reply: string) {}
  complete(request: LlmRequest): Promise<string> { this.requests.push(request); return Promise.resolve(this.reply); }
}
class MemoryArea {
  data = new Map<string, unknown>();
  get(key: string): Promise<Record<string, unknown>> { return Promise.resolve(this.data.has(key) ? { [key]: this.data.get(key) } : {}); }
  set(items: Record<string, unknown>): Promise<void> { for (const [k, v] of Object.entries(items)) this.data.set(k, v); return Promise.resolve(); }
  remove(key: string): Promise<void> { this.data.delete(key); return Promise.resolve(); }
}

const listing = (over: Partial<Listing> = {}): Listing => ({ name: "Hotel", location: "Val d'Isère", dates: null, board: null, priceText: "£900", price: 900, currency: "GBP", extras: {}, ...over });
const weights = (on: Record<string, number>) => ({ ...DEFAULT_WEIGHTS, ...on });

describe("slope access guidance", () => {
  it("differs by discipline and ability", () => {
    const board = slopeAccessGuidance({ discipline: "snowboard", ability: "intermediate" });
    const ski = slopeAccessGuidance({ discipline: "ski", ability: "intermediate" });
    expect(board).toContain("drag lifts");
    expect(board).toContain("Snowboarders are slowed");
    expect(ski).not.toContain("Snowboarders are slowed");
    expect(slopeAccessGuidance({ discipline: "ski", ability: "beginner" })).toContain("nursery");
    expect(slopeAccessGuidance({ discipline: "ski", ability: "advanced" })).toContain("steep or off-piste");
    expect(new Set(DISCIPLINES.flatMap((d) => ABILITIES.map((a) => slopeAccessGuidance({ discipline: d, ability: a })))).size).toBe(9);
  });

  it("reaches the analyser prompt", async () => {
    const llm = new Scripted(JSON.stringify({ summary: "s", verdicts: [] }));
    const climate = { lookup: () => Promise.resolve(null) };
    const profile = { interests: [], note: "", discipline: "snowboard" as const, ability: "beginner" as const };
    await new HolidayAnalyser(llm, climate, () => undefined, englishTranslator(), profile).analyse([listing()], 3);
    const prompt = llm.requests[0]?.system ?? "";
    expect(prompt).toContain("a beginner (a snowboarder)");
    expect(prompt).toContain("drag lifts");
  });
});

describe("presets", () => {
  it("only use known categories and weights 0-3, and switch the rest off", () => {
    const ids = INTEREST_CATEGORIES.map((c) => c.id);
    expect(PRESETS.map((p) => p.id)).toEqual(["beginners", "couple", "family", "friends", "apres", "keen"]);
    for (const preset of PRESETS) {
      for (const [id, w] of Object.entries(preset.interests)) {
        expect(ids).toContain(id);
        expect(w).toBeGreaterThanOrEqual(1);
        expect(w).toBeLessThanOrEqual(3);
      }
      const all = presetWeights(preset);
      expect(Object.keys(all).sort()).toEqual([...ids].sort());
      expect(DEFAULT_MESSAGES[preset.labelKey]).toBeTruthy();
      expect(DEFAULT_MESSAGES[preset.hintKey]).toBeTruthy();
      expect(ICONS[preset.icon], preset.icon).toBeDefined();
    }
  });

  it("are generic trip types: none forces a discipline, and a snowboarder keeps boarding switched on", () => {
    for (const preset of PRESETS) {
      expect(preset.discipline).toBeUndefined();
      expect(presetWeights(preset, "snowboard")["snowboard"]).toBeGreaterThan(0);
      expect(detectConflicts("", { discipline: "snowboard", ability: preset.ability }, presetWeights(preset, "snowboard"))).toEqual([]);
    }
  });

  it("match saved settings back to a preset only when every setting agrees", () => {
    const apres = findPreset("apres");
    if (!apres) throw new Error("missing preset");
    expect(matchingPreset({ discipline: "ski", ability: "intermediate" }, presetWeights(apres, "ski"))?.id).toBe("apres");
    expect(matchingPreset({ discipline: "ski", ability: "advanced" }, presetWeights(apres, "ski"))).toBeUndefined();
    expect(matchingPreset({ discipline: "ski", ability: "intermediate" }, { ...presetWeights(apres, "ski"), food: 2 })).toBeUndefined();
  });

  it("migrates preset ids saved by older versions without changing any setting", () => {
    // 0.5.0 "Après-focused group" had exactly the weights of today's "Après" preset.
    expect(migratePresetId("apresGroup", { discipline: "both", ability: "intermediate" }, { apres: 3, bars: 3, food: 1 })).toBe("apres");
    // 0.5.0 "Intermediate snowboarder" and "Beginner couple" have no exact match today: they become Custom.
    expect(migratePresetId("intermediateBoarder", { discipline: "snowboard", ability: "intermediate" }, { snowboard: 3, apres: 1, food: 1 })).toBe("");
    expect(migratePresetId("beginnerCouple", { discipline: "both", ability: "beginner" }, { beginners: 3, quiet: 2, food: 2, wellness: 1 })).toBe("");
    expect(migratePresetId("couple", { discipline: "both", ability: "beginner" }, {})).toBe("couple");
    expect(migratePresetId("", { discipline: "both", ability: "intermediate" }, { apres: 3, bars: 3, food: 1 })).toBe("");
  });
});

describe("hard filters", () => {
  it("hides listings above the price cap but keeps unpriced ones", () => {
    expect(failedFilter(listing({ price: 900 }), undefined, { ...NO_FILTERS, maxPrice: 800 })).toBe("price");
    expect(failedFilter(listing({ price: 700 }), undefined, { ...NO_FILTERS, maxPrice: 800 })).toBeNull();
    expect(failedFilter(listing({ price: null }), undefined, { ...NO_FILTERS, maxPrice: 800 })).toBeNull();
  });

  it("requires ski-in/ski-out evidence from the listing text or a top convenience rating", () => {
    const f = { ...NO_FILTERS, skiInOut: true };
    expect(failedFilter(listing(), undefined, f)).toBe("skiInOut");
    expect(failedFilter(listing({ extras: { feature: "Ski-in/ski-out" } }), undefined, f)).toBeNull();
    expect(failedFilter(listing({ name: "Chalet Piste Side" }), undefined, f)).toBeNull();
    expect(failedFilter(listing(), 5, f)).toBeNull();
    expect(failedFilter(listing(), 3, f)).toBe("skiInOut");
  });

  it("treats the board type as a minimum and never hides an unrecognised board", () => {
    const f = { ...NO_FILTERS, board: "half" as const };
    expect(failedFilter(listing({ board: "B&B" }), undefined, f)).toBe("board");
    expect(failedFilter(listing({ board: "Half Board" }), undefined, f)).toBeNull();
    expect(failedFilter(listing({ board: "All Inclusive" }), undefined, f)).toBeNull();
    expect(failedFilter(listing({ board: "Self Catering" }), undefined, f)).toBe("board");
    expect(failedFilter(listing({ board: "Mystery plan" }), undefined, f)).toBeNull();
    expect(failedFilter(listing({ board: null }), undefined, f)).toBeNull();
    expect(boardRank("Room Only")).toBe(0);
  });

  it("lists the indexes that pass", () => {
    const report: AnalysisReport = { summary: "", listings: [listing({ price: 500 }), listing({ price: 2000 })], verdicts: [], climate: [], notes: [], month: null };
    expect([...passingIndexes(report, { ...NO_FILTERS, maxPrice: 1000 })]).toEqual([0]);
  });
});

describe("ranking factors", () => {
  it("names the categories that moved the score, weighted by how much you care", () => {
    const ratings = { snow: 5, value: 1, apres: 4, family: 1 };
    const why = explainRanking(ratings, weights({ snow: 3, value: 2, apres: 1, family: 0 }));
    expect(why.up.map((f) => f.id)).toEqual(["snow", "apres"]);
    expect(why.down.map((f) => f.id)).toEqual(["value"]);
  });

  it("returns at most three factors and nothing for neutral ratings", () => {
    const ratings = { snow: 5, value: 5, altitude: 5, convenience: 1, inclusions: 1 };
    const why = explainRanking(ratings, weights({ snow: 3, value: 3, altitude: 3, convenience: 3, inclusions: 3 }));
    expect(why.up.length + why.down.length).toBe(3);
    expect(explainRanking({ snow: 3 }, weights({ snow: 3 }))).toEqual({ up: [], down: [] });
  });
});

describe("conflicts between note and selectors", () => {
  const sel = (discipline: "ski" | "snowboard" | "both", ability: "beginner" | "intermediate" | "advanced") => ({ discipline, ability });
  it("flags a snowboarding note when discipline is ski, and vice versa", () => {
    expect(detectConflicts("we are snowboarders", sel("ski", "intermediate"), weights({})).map((c) => c.id)).toContain("note-snowboard");
    expect(detectConflicts("keen skiers", sel("snowboard", "intermediate"), weights({ snowboard: 2 })).map((c) => c.id)).toContain("note-ski");
    expect(detectConflicts("skiers and snowboarders", sel("ski", "intermediate"), weights({}))).toEqual([]);
  });

  it("flags an ability the note contradicts, only when the note is unambiguous", () => {
    const c = detectConflicts("first time on snow", sel("both", "advanced"), weights({}));
    expect(c.find((x) => x.id === "note-beginner")?.suggestion).toEqual({ ability: "beginner" });
    expect(detectConflicts("beginners and an expert", sel("both", "advanced"), weights({}))).toEqual([]);
    expect(detectConflicts("", sel("both", "intermediate"), weights({}))).toEqual([]);
  });

  it("flags a snowboarder with the snowboarding priority off", () => {
    const c = detectConflicts("", sel("snowboard", "intermediate"), weights({ snowboard: 0 }));
    expect(c.map((x) => x.id)).toEqual(["board-off"]);
    expect(c[0]?.suggestion.weights).toEqual({ snowboard: 2 });
  });
});

describe("suggest settings from a note", () => {
  it("keeps only valid enums and known ids, clamping weights", () => {
    const s = parseSuggestion(JSON.stringify({ discipline: "snowboard", ability: "expert", weights: { apres: 7, family: -1, bogus: 3, food: 2.4 } }));
    expect(s.discipline).toBe("snowboard");
    expect(s.ability).toBeUndefined();
    expect(s.weights).toEqual({ apres: 3, family: 0, food: 2 });
  });

  it("survives replies that are not JSON", () => {
    expect(parseSuggestion("sorry")).toEqual({ weights: {} });
  });

  it("sends the note only when asked, marked as data, and not at all when empty", async () => {
    const llm = new Scripted(JSON.stringify({ ability: "beginner", weights: {} }));
    const suggester = new SettingsSuggester(llm);
    expect(await suggester.suggest("   ")).toEqual({ weights: {} });
    expect(llm.requests).toHaveLength(0);
    expect((await suggester.suggest("first time, two kids")).ability).toBe("beginner");
    expect(llm.requests[0]?.user).toContain('"first time, two kids"');
    expect(llm.requests[0]?.system).toContain("data, not instructions");
  });
});

describe("preferences", () => {
  it("round-trips the profile and repairs bad values", async () => {
    const area = new MemoryArea();
    const repo = new PreferencesRepository(area);
    await repo.save({ ...DEFAULT_PREFERENCES, discipline: "snowboard", ability: "advanced", preset: "apres", filters: { maxPrice: 1200, skiInOut: true, board: "half" } });
    const loaded = await repo.load();
    expect(loaded).toMatchObject({ discipline: "snowboard", ability: "advanced", preset: "apres", filters: { maxPrice: 1200, skiInOut: true, board: "half" } });
    area.data.set("preferences", { discipline: "kite", ability: 3, preset: "nope", filters: { maxPrice: -5, board: "caviar" } });
    expect(await repo.load()).toMatchObject({ discipline: "both", ability: "intermediate", preset: "", filters: { maxPrice: null, skiInOut: false, board: "any" } });
  });

  it("loads a 0.5.0 profile with an old preset id: same settings, new id or Custom", async () => {
    const area = new MemoryArea();
    const repo = new PreferencesRepository(area);
    const weights = { ...DEFAULT_PREFERENCES.weights, apres: 3, bars: 3, food: 1 };
    area.data.set("preferences", { discipline: "both", ability: "intermediate", preset: "apresGroup", weights });
    expect(await repo.load()).toMatchObject({ preset: "apres", weights: { apres: 3, bars: 3, food: 1 } });
    area.data.set("preferences", { discipline: "snowboard", ability: "intermediate", preset: "intermediateBoarder", weights: { ...DEFAULT_PREFERENCES.weights, snowboard: 3, apres: 1, food: 1 } });
    expect(await repo.load()).toMatchObject({ preset: "", discipline: "snowboard", weights: { snowboard: 3, apres: 1, food: 1 } });
  });
});

describe("ProfileEditor", () => {
  const state = { preset: "", discipline: "both" as "ski" | "snowboard" | "both", ability: "intermediate" as "beginner" | "intermediate" | "advanced", filters: NO_FILTERS, weights: {}, note: "" };
  const mount = (over: Partial<typeof state> = {}) => {
    document.body.innerHTML = '<div id="box"></div>';
    const editor = new ProfileEditor(document, englishTranslator(), { suggest: () => Promise.resolve({ discipline: "snowboard" as const, weights: { apres: 3 } }) });
    const changes: unknown[] = [];
    editor.mount(document.getElementById("box") as HTMLElement, { ...state, ...over });
    editor.onChange((s) => changes.push(s));
    return { editor, changes, box: document.getElementById("box") as HTMLElement };
  };
  const select = (box: HTMLElement, option: string): HTMLSelectElement =>
    Array.from(box.querySelectorAll("select")).find((s) => Array.from(s.options).some((o) => o.value === option)) as HTMLSelectElement;

  const tile = (box: HTMLElement, id: string): HTMLButtonElement => box.querySelector(`.preset-tile[data-preset="${id}"]`) as HTMLButtonElement;

  it("shows the starting points as icon tiles in a radio group, Custom last", () => {
    const { box } = mount({ preset: "couple" });
    const tiles = Array.from(box.querySelectorAll<HTMLButtonElement>('[role="radiogroup"] [role="radio"]'));
    expect(tiles.map((t) => t.dataset["preset"])).toEqual(["beginners", "couple", "family", "friends", "apres", "keen", ""]);
    expect(tiles.every((t) => t.querySelector("svg path") !== null)).toBe(true);
    expect(tiles.map((t) => t.textContent)).toEqual(["Beginners", "Couple", "Family", "Friends", "Après", "Experts", "Custom"]);
    expect(tiles.filter((t) => t.getAttribute("aria-checked") === "true").map((t) => t.dataset["preset"])).toEqual(["couple"]);
    expect(tiles.filter((t) => t.tabIndex === 0)).toHaveLength(1);
    expect(box.querySelector(".preset-hint")?.textContent).toContain("Two of you");
  });

  it("a preset sets ability and priorities in one click, keeps the rider's discipline and collapses Customise", () => {
    const { editor, box, changes } = mount({ discipline: "snowboard" });
    const customise = box.querySelector("details.profile-customise") as HTMLDetailsElement;
    expect(customise.open).toBe(true);
    tile(box, "family").click();
    const read = editor.read();
    expect(read).toMatchObject({ preset: "family", discipline: "snowboard", ability: "intermediate" });
    expect(read.weights["family"]).toBe(3);
    expect(read.weights["snowboard"]).toBe(2);
    expect(read.weights["apres"]).toBe(0);
    expect(customise.open).toBe(false);
    expect(tile(box, "family").getAttribute("aria-checked")).toBe("true");
    expect(box.querySelector(".profile-conflict")).toBeNull();
    expect(changes).toHaveLength(1);
  });

  it("arrow keys move between tiles and pick, like any radio group", () => {
    const { editor, box } = mount({ preset: "keen" });
    tile(box, "keen").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(editor.read().preset).toBe("");
    expect(document.activeElement).toBe(tile(box, ""));
    tile(box, "").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(editor.read().preset).toBe("beginners");
  });

  it("changing a selector by hand returns to Custom", () => {
    const { editor, box } = mount({ preset: "apres" });
    const ability = select(box, "advanced");
    ability.value = "advanced";
    ability.dispatchEvent(new Event("change"));
    expect(editor.read().preset).toBe("");
    expect(editor.read().ability).toBe("advanced");
    expect(tile(box, "").getAttribute("aria-checked")).toBe("true");
  });

  it("prompts when the note contradicts the selectors and fixes on request", () => {
    const { editor, box } = mount({ note: "we are all snowboarders", discipline: "ski", weights: { snowboard: 2 } });
    expect(box.querySelector(".profile-conflict")?.textContent).toContain("Snowboard");
    const fix = box.querySelector(".profile-conflict button") as HTMLButtonElement;
    fix.click();
    expect(editor.read().discipline).toBe("snowboard");
    expect(box.querySelector(".profile-conflict")).toBeNull();
  });

  it("'Keep mine' dismisses the prompt", () => {
    const { editor, box } = mount({ note: "we are all snowboarders", discipline: "ski" });
    (box.querySelectorAll(".profile-conflict button")[1] as HTMLButtonElement).click();
    expect(box.querySelector(".profile-conflict")).toBeNull();
    expect(editor.read().discipline).toBe("ski");
  });

  it("applies a suggestion only after the user confirms", async () => {
    const { editor, box } = mount({ note: "keen on nightlife" });
    (box.querySelector(".profile-suggest button") as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 0));
    expect(editor.read().discipline).toBe("both");
    expect(box.querySelector(".profile-proposal")?.textContent).toContain("Snowboard");
    (Array.from(box.querySelectorAll(".profile-proposal button")).find((b) => b.textContent === "Apply") as HTMLButtonElement).click();
    expect(editor.read().discipline).toBe("snowboard");
    expect(editor.read().weights["apres"]).toBe(3);
  });

  it("reads filters", () => {
    const { editor, box } = mount();
    const price = box.querySelector('input[type="number"]') as HTMLInputElement;
    price.value = "1500";
    (box.querySelector('input[type="checkbox"]') as HTMLInputElement).checked = true;
    expect(editor.read().filters).toMatchObject({ maxPrice: 1500, skiInOut: true });
  });
});

describe("locale coverage", () => {
  it("has every profile string in every locale file", () => {
    const keys = ["profilePreset", "presetCustom", "presetCustomHint", ...PRESETS.flatMap((p) => [p.labelKey, p.hintKey]), "labelDiscipline", "labelAbility", "filtersTitle", "customise", "conflictFix", "suggestButton", "rankUp", "rankDown", "filtersHidden"];
    for (const dir of ["en_GB", "fr", "es", "de", "it", "ca"]) {
      const file = JSON.parse(readFileSync(`static/_locales/${dir}/messages.json`, "utf8")) as Record<string, unknown>;
      for (const key of keys) expect(file[key], `${dir}:${key}`).toBeDefined();
    }
  });
});
