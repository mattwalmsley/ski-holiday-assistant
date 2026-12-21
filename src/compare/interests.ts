import type { Weights } from "./ratings";
import type { Ability, Discipline } from "./profile";

/**
 * A personal priority the AI rates from the listing text and what it knows about the resort.
 * To add one: append an entry here and add its `labelKey` to the locale files (a test checks both).
 */
export interface InterestCategory {
  readonly id: string;
  readonly labelKey: string;
  /** Short English definition sent to the AI, so every model scores the same thing. */
  readonly aiHint: string;
}

export const INTEREST_CATEGORIES: readonly InterestCategory[] = [
  { id: "apres", labelKey: "catApres", aiHint: "apres-ski and nightlife: lively bars, clubs and music after the slopes" },
  { id: "family", labelKey: "catFamily", aiHint: "family-friendliness: kids' ski school, nursery slopes, child-friendly facilities and easy logistics" },
  { id: "food", labelKey: "catFood", aiHint: "food and restaurants: variety and quality of dining in the resort and on the mountain" },
  { id: "bars", labelKey: "catBars", aiHint: "bars and pubs: how many and how varied the bars are" },
  { id: "luxury", labelKey: "catLuxury", aiHint: "luxury and comfort: high-end hotels or chalets, premium service" },
  { id: "beginners", labelKey: "catBeginners", aiHint: "suitability for beginners: gentle runs, good ski schools, easy lifts" },
  { id: "advanced", labelKey: "catAdvanced", aiHint: "advanced and off-piste skiing: steep or challenging terrain, freeride, big vertical" },
  { id: "snowboard", labelKey: "catSnowboard", aiHint: "snowboarding and terrain parks: parks, freeride terrain, few flat sections or drag lifts" },
  { id: "wellness", labelKey: "catWellness", aiHint: "spa and wellness: spas, pools and saunas" },
  { id: "quiet", labelKey: "catQuiet", aiHint: "quiet and relaxed atmosphere: peaceful, village charm, not party-focused" },
  { id: "crosscountry", labelKey: "catCrossCountry", aiHint: "cross-country skiing: nordic trails and loipes" },
  { id: "offslope", labelKey: "catOffSlope", aiHint: "things to do off the slopes: sights, activities and a town worth exploring" },
];

/** Most priorities sent to the AI in one request, to keep prompts and replies a bounded size. */
export const MAX_ACTIVE_INTERESTS = 6;
/** Longest "what matters to me" note kept and sent. */
export const MAX_NOTE_LENGTH = 300;

/** The switched-on priorities (weight above Off), highest weight first, capped at MAX_ACTIVE_INTERESTS. */
export function enabledInterests(weights: Weights): InterestCategory[] {
  return INTEREST_CATEGORIES
    .map((category, order) => ({ category, order, weight: weights[category.id] ?? 0 }))
    .filter((entry) => entry.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.order - b.order)
    .slice(0, MAX_ACTIVE_INTERESTS)
    .map((entry) => entry.category);
}

/** Trims, collapses whitespace and control characters, and caps the length. */
export function cleanNote(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NOTE_LENGTH);
}

/** What the analyser needs to know about this traveller. */
export interface TravellerProfile {
  readonly interests: readonly InterestCategory[];
  readonly note: string;
  readonly discipline: Discipline;
  readonly ability: Ability;
}

export const EMPTY_PROFILE: TravellerProfile = { interests: [], note: "", discipline: "both", ability: "intermediate" };
