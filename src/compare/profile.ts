import { INTEREST_CATEGORIES } from "./interests";
import type { Ratings, Weights } from "./ratings";
import type { AnalysisReport, Listing } from "../types";
import type { IconName } from "../ui/icons";

export const DISCIPLINES = ["ski", "snowboard", "both"] as const;
export type Discipline = (typeof DISCIPLINES)[number];
export const ABILITIES = ["beginner", "intermediate", "advanced"] as const;
export type Ability = (typeof ABILITIES)[number];

export const isDiscipline = (v: unknown): v is Discipline => typeof v === "string" && (DISCIPLINES as readonly string[]).includes(v);
export const isAbility = (v: unknown): v is Ability => typeof v === "string" && (ABILITIES as readonly string[]).includes(v);

/** Lowest board type that is acceptable; "any" switches the filter off. */
export const BOARD_FILTERS = ["any", "selfcatering", "bb", "half", "full", "allinc"] as const;
export type BoardFilter = (typeof BOARD_FILTERS)[number];

/** Hard filters: deals that fail them are hidden (weights, by contrast, only change the ranking). */
export interface Filters {
  /** Highest price per listing, in the page's own currency; null = no cap. */
  readonly maxPrice: number | null;
  readonly skiInOut: boolean;
  readonly board: BoardFilter;
}

export const NO_FILTERS: Filters = { maxPrice: null, skiInOut: false, board: "any" };

export interface ProfileSelection {
  readonly discipline: Discipline;
  readonly ability: Ability;
}

export const DEFAULT_SELECTION: ProfileSelection = { discipline: "both", ability: "intermediate" };

/** A one-click starting point for the kind of trip: sets ability and which priorities count. Filters are never touched. */
export interface Preset {
  readonly id: string;
  readonly labelKey: string;
  /** One line on who it suits, shown under the chooser. */
  readonly hintKey: string;
  readonly icon: IconName;
  readonly ability: Ability;
  /** Left out: the traveller's own Rides choice is kept, because skiers and snowboarders take every kind of trip. */
  readonly discipline?: Discipline;
  /** Interest weights 0-3; every interest not listed is switched off. */
  readonly interests: Readonly<Record<string, number>>;
}

export const PRESETS: readonly Preset[] = [
  { id: "beginners", labelKey: "presetBeginners", hintKey: "presetBeginnersHint", icon: "school", ability: "beginner", interests: { beginners: 3, food: 1, quiet: 1 } },
  { id: "couple", labelKey: "presetCouple", hintKey: "presetCoupleHint", icon: "favorite", ability: "intermediate", interests: { food: 3, quiet: 2, wellness: 2, luxury: 1 } },
  { id: "family", labelKey: "presetFamily", hintKey: "presetFamilyHint", icon: "familyRestroom", ability: "intermediate", interests: { family: 3, beginners: 2, quiet: 1, food: 1 } },
  { id: "friends", labelKey: "presetFriends", hintKey: "presetFriendsHint", icon: "groups", ability: "intermediate", interests: { apres: 2, food: 2, bars: 1, offslope: 1 } },
  { id: "apres", labelKey: "presetApres", hintKey: "presetApresHint", icon: "nightlife", ability: "intermediate", interests: { apres: 3, bars: 3, food: 1 } },
  { id: "keen", labelKey: "presetKeen", hintKey: "presetKeenHint", icon: "downhillSkiing", ability: "advanced", interests: { advanced: 3, food: 1 } },
];

export const findPreset = (id: string): Preset | undefined => PRESETS.find((p) => p.id === id);

/**
 * All interest weights for a preset (switched-off ones explicit, so applying a preset replaces the old mix).
 * A snowboarder keeps snowboarding switched on, so no preset leaves the "you ride but ignore boarding" prompt behind.
 */
export function presetWeights(preset: Preset, discipline: Discipline = preset.discipline ?? "both"): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { id } of INTEREST_CATEGORIES) out[id] = preset.interests[id] ?? 0;
  if (discipline === "snowboard" && (out["snowboard"] ?? 0) === 0) out["snowboard"] = 2;
  return out;
}

/** The preset that produces exactly these settings, if any (used to carry saved settings across preset changes). */
export function matchingPreset(selection: ProfileSelection, weights: Readonly<Record<string, number>>): Preset | undefined {
  return PRESETS.find((preset) => {
    if (preset.ability !== selection.ability) return false;
    if (preset.discipline && preset.discipline !== selection.discipline) return false;
    const expected = presetWeights(preset, selection.discipline);
    return INTEREST_CATEGORIES.every(({ id }) => (weights[id] ?? 0) === expected[id]);
  });
}

/**
 * The preset id to show for saved settings. Ids from older versions (or ones since removed) become the
 * preset that matches the saved settings exactly, otherwise Custom; the saved weights themselves never change.
 */
export function migratePresetId(id: string, selection: ProfileSelection, weights: Readonly<Record<string, number>>): string {
  if (id === "" || findPreset(id)) return id;
  return matchingPreset(selection, weights)?.id ?? "";
}

/**
 * What "slope access" (the AI's convenience score) should mean for this traveller. Sent with every
 * analysis, so switching discipline or ability changes the reasoning and therefore the ranking.
 */
export function slopeAccessGuidance({ discipline, ability }: ProfileSelection): string {
  const who = discipline === "both" ? "a mixed group of skiers and snowboarders" : discipline === "ski" ? "a skier" : "a snowboarder";
  const lines = [`The traveller is ${ability === "advanced" ? "an" : "a"} ${ability} (${who}). Judge "convenience" (slope access) for them:`];
  if (discipline !== "ski") {
    lines.push("- Snowboarders are slowed by flat sections, long traverses and drag lifts (T-bars, button lifts); penalise resorts or villages that depend on them to reach the slopes, and favour gondolas, chairlifts and a direct run back to the village.");
  }
  if (discipline !== "snowboard") {
    lines.push("- Skiers are fine on drag lifts and flats; what matters is how quickly the accommodation connects to the lifts and the right pistes.");
  }
  if (ability === "beginner") lines.push("- A beginner needs gentle nursery slopes, a ski school and easy lifts close to the accommodation; steep or complex access is a real drawback.");
  else if (ability === "advanced") lines.push("- An advanced rider values fast, high-capacity lifts and quick access to steep or off-piste terrain over gentle runs near the door.");
  else lines.push("- An intermediate rider wants a good spread of blue and red runs reachable without long transfers or tricky access.");
  return lines.join("\n");
}

const BOARD_RANK: Readonly<Record<BoardFilter, number>> = { any: -1, selfcatering: 0, bb: 1, half: 2, full: 3, allinc: 4 };

/** Reads free-text board basis ("Half Board", "B&B", "Self Catering", "All Inclusive"); null = unrecognised. */
export function boardRank(text: string | null): number | null {
  if (!text) return null;
  const s = text.toLowerCase();
  if (/all[\s-]*inclusive/.test(s)) return 4;
  if (/full[\s-]*board/.test(s)) return 3;
  if (/half[\s-]*board|\bhb\b|dinner|demi/.test(s)) return 2;
  if (/b\s*&\s*b|bed\s*(and|&)\s*breakfast|breakfast/.test(s)) return 1;
  if (/self[\s-]*cater|room[\s-]*only|\bro\b|accommodation only/.test(s)) return 0;
  return null;
}

const SKI_IN_OUT = /ski[\s-]*in[\s/,-]*(ski[\s-]*)?out|piste[\s-]*side|slope[\s-]*side|on the (piste|slopes)/i;

/** Why a listing was hidden, or null when it passes every filter. Unknown data never hides a deal, except for ski-in/out. */
export function failedFilter(listing: Listing, convenience: number | undefined, filters: Filters): "price" | "skiInOut" | "board" | null {
  if (filters.maxPrice !== null && listing.price !== null && listing.price > filters.maxPrice) return "price";
  if (filters.skiInOut) {
    const text = [listing.name, listing.location, listing.board, ...Object.values(listing.extras)].filter(Boolean).join(" ");
    if (!SKI_IN_OUT.test(text) && (convenience ?? 0) < 5) return "skiInOut";
  }
  if (filters.board !== "any") {
    const rank = boardRank(listing.board);
    if (rank !== null && rank < BOARD_RANK[filters.board]) return "board";
  }
  return null;
}

/** Indexes of listings that pass the filters. */
export function passingIndexes(report: AnalysisReport, filters: Filters): Set<number> {
  const out = new Set<number>();
  report.listings.forEach((listing, index) => {
    const convenience = report.verdicts.find((v) => v.index === index)?.convenience;
    if (failedFilter(listing, convenience, filters) === null) out.add(index);
  });
  return out;
}

export interface Factor {
  readonly id: string;
  /** Positive = pushed the overall rating up. */
  readonly impact: number;
}

/**
 * The few categories that moved a deal's rating most: weight x (stars - 3), so a strong category you
 * care about counts, and a weak one you ignore doesn't. Up to `max` factors, biggest effect first.
 */
export function explainRanking(ratings: Ratings, weights: Weights, max = 3): { up: Factor[]; down: Factor[] } {
  const factors: Factor[] = [];
  for (const [id, stars] of Object.entries(ratings)) {
    const weight = weights[id] ?? 0;
    if (stars === undefined || weight <= 0) continue;
    const impact = weight * (stars - 3);
    if (Math.abs(impact) >= 1) factors.push({ id, impact });
  }
  factors.sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact) || a.id.localeCompare(b.id));
  const top = factors.slice(0, max);
  return { up: top.filter((f) => f.impact > 0), down: top.filter((f) => f.impact < 0) };
}

export interface Conflict {
  readonly id: string;
  /** Locale key; $1 is the value the note suggests, translated by the UI via valueKey. */
  readonly messageKey: string;
  readonly valueKey: string;
  readonly suggestion: { readonly discipline?: Discipline; readonly ability?: Ability; readonly weights?: Readonly<Record<string, number>> };
}

/** The note says one thing and the selectors another. Pure text matching; the AI is not involved. */
export function detectConflicts(note: string, selection: ProfileSelection, weights: Weights): Conflict[] {
  const out: Conflict[] = [];
  const text = note.toLowerCase();
  const board = /snowboard|\bboarder|\bboarding\b/.test(text);
  const ski = /\bski(er|ers|ing|s)?\b/.test(text.replace(/snowboard\w*/g, ""));
  if (board && !ski && selection.discipline === "ski") {
    out.push({ id: "note-snowboard", messageKey: "conflictDiscipline", valueKey: "disciplineSnowboard", suggestion: { discipline: "snowboard" } });
  } else if (ski && !board && selection.discipline === "snowboard") {
    out.push({ id: "note-ski", messageKey: "conflictDiscipline", valueKey: "disciplineSki", suggestion: { discipline: "ski" } });
  }
  const claims: Ability[] = [];
  if (/\bbeginner|first[\s-]*time|never (skied|snowboarded)|learning to\b/.test(text)) claims.push("beginner");
  if (/\badvanced|\bexpert|off[\s-]?piste|black runs/.test(text)) claims.push("advanced");
  if (/\bintermediate|red runs|blue runs/.test(text)) claims.push("intermediate");
  const claim = claims.length === 1 ? claims[0] : undefined;
  if (claim && claim !== selection.ability) {
    out.push({ id: `note-${claim}`, messageKey: "conflictAbility", valueKey: abilityKey(claim), suggestion: { ability: claim } });
  }
  if (selection.discipline === "snowboard" && (weights["snowboard"] ?? 0) === 0) {
    out.push({ id: "board-off", messageKey: "conflictBoardOff", valueKey: "weightNormal", suggestion: { weights: { snowboard: 2 } } });
  }
  return out;
}

const ABILITY_KEYS: Readonly<Record<Ability, string>> = { beginner: "abilityBeginner", intermediate: "abilityIntermediate", advanced: "abilityAdvanced" };
const DISCIPLINE_KEYS: Readonly<Record<Discipline, string>> = { ski: "disciplineSki", snowboard: "disciplineSnowboard", both: "disciplineBoth" };
export const abilityKey = (a: Ability): string => ABILITY_KEYS[a];
export const disciplineKey = (d: Discipline): string => DISCIPLINE_KEYS[d];
