import type { StorageAreaLike } from "./repository";
import { cleanNote } from "../compare/interests";
import { ALL_CATEGORIES, DEFAULT_WEIGHTS, type Weights } from "../compare/ratings";
import { asNumber, asRecord, asString } from "../util";
import { BOARD_FILTERS, DEFAULT_SELECTION, NO_FILTERS, isAbility, migratePresetId, isDiscipline, type Ability, type BoardFilter, type Discipline, type Filters } from "../compare/profile";
import { isSupportedLocale, type LanguagePreference } from "../i18n/locales";

export type ThemePreference = "system" | "light" | "dark";

export interface Preferences {
  readonly theme: ThemePreference;
  /** Mirror settings (including the API key) to the user's Chrome account. Off by default. */
  readonly backupToAccount: boolean;
  /** How much each rating category counts (0 = hidden). */
  readonly weights: Weights;
  /** Optional https tile URL template for the map ({z}/{x}/{y}); empty = OpenStreetMap. */
  readonly tileUrl: string;
  /** "auto" follows the browser language; otherwise a supported locale code such as "de_CH". */
  readonly language: LanguagePreference;
  /** Optional free text: what matters to this traveller. Sent to the AI with the listings. */
  readonly note: string;
  /** What the traveller rides; shapes the slope-access reasoning. Stored locally, sent to the AI only as a word. */
  readonly discipline: Discipline;
  readonly ability: Ability;
  /** The preset last picked ("" = custom); cleared as soon as a selector is changed by hand. */
  readonly preset: string;
  /** Hard filters: deals that fail them are hidden. */
  readonly filters: Filters;
}

export const DEFAULT_PREFERENCES: Preferences = { theme: "system", backupToAccount: false, weights: DEFAULT_WEIGHTS, tileUrl: "", language: "auto", note: "", ...DEFAULT_SELECTION, preset: "", filters: NO_FILTERS };
const KEY = "preferences";

/** Non-secret UI preferences; never contains the API key. */
export class PreferencesRepository {
  constructor(private readonly area: StorageAreaLike) {}

  async load(): Promise<Preferences> {
    const raw = asRecord((await this.area.get(KEY))[KEY]);
    const theme = asString(raw?.["theme"]);
    const weights = parseWeights(raw?.["weights"]);
    const discipline = isDiscipline(raw?.["discipline"]) ? raw["discipline"] : DEFAULT_SELECTION.discipline;
    const ability = isAbility(raw?.["ability"]) ? raw["ability"] : DEFAULT_SELECTION.ability;
    return {
      theme: theme === "light" || theme === "dark" ? theme : "system",
      backupToAccount: raw?.["backupToAccount"] === true,
      weights,
      tileUrl: asString(raw?.["tileUrl"]) ?? "",
      language: parseLanguage(raw?.["language"]),
      note: cleanNote(asString(raw?.["note"]) ?? ""),
      discipline,
      ability,
      preset: migratePresetId(asString(raw?.["preset"]) ?? "", { discipline, ability }, weights),
      filters: parseFilters(raw?.["filters"]),
    };
  }

  async save(prefs: Preferences): Promise<void> {
    await this.area.set({ [KEY]: prefs });
  }
}

function parseFilters(raw: unknown): Filters {
  const r = asRecord(raw);
  const max = asNumber(r?.["maxPrice"]);
  const board = asString(r?.["board"]);
  return {
    maxPrice: max !== null && max > 0 ? Math.round(max) : null,
    skiInOut: r?.["skiInOut"] === true,
    board: (BOARD_FILTERS as readonly string[]).includes(board ?? "") ? (board as BoardFilter) : "any",
  };
}

function parseLanguage(raw: unknown): LanguagePreference {
  const value = asString(raw);
  return value !== null && isSupportedLocale(value) ? value : "auto";
}

function parseWeights(raw: unknown): Weights {
  const r = asRecord(raw);
  const out = { ...DEFAULT_WEIGHTS };
  for (const { id } of ALL_CATEGORIES) {
    const n = asNumber(r?.[id]);
    if (n !== null) out[id] = Math.min(3, Math.max(0, Math.round(n)));
  }
  return out;
}
