import { INTEREST_CATEGORIES, type InterestCategory } from "../compare/interests";
import {
  ABILITIES, BOARD_FILTERS, DISCIPLINES, PRESETS, abilityKey, detectConflicts, disciplineKey, findPreset, isAbility, isDiscipline, presetWeights,
  type Ability, type BoardFilter, type Conflict, type Discipline, type Filters,
} from "../compare/profile";
import { ALL_CATEGORIES, WEIGHT_LEVELS } from "../compare/ratings";
import type { SuggestedSettings } from "../compare/suggest";
import type { Translator } from "../i18n/translator";
import { PrioritiesEditor } from "./priorities";

/** Everything the profile box edits. Weights cover the personal priorities only. */
export interface ProfileState {
  /** Id of the chosen preset, or "" for custom. */
  readonly preset: string;
  readonly discipline: Discipline;
  readonly ability: Ability;
  readonly filters: Filters;
  readonly weights: Readonly<Record<string, number>>;
  readonly note: string;
}

export interface ProfileEditorOptions {
  /** Asks the AI to map the note onto selectors. Only called when the user presses the button. */
  readonly suggest?: (note: string) => Promise<SuggestedSettings>;
}

const BOARD_LABELS: Readonly<Record<BoardFilter, string>> = {
  any: "boardAny", selfcatering: "boardSelfcatering", bb: "boardBb", half: "boardHalf", full: "boardFull", allinc: "boardAllinc",
};

/**
 * The traveller's profile: a preset, discipline and ability, hard filters, and (behind "Customise")
 * the weighted priorities and note. Shared by the side panel and Settings. A preset sets the
 * selectors in one click and tucks the detail away; touching a selector by hand returns to "Custom".
 */
export class ProfileEditor {
  private readonly priorities: PrioritiesEditor;
  private listener: (state: ProfileState) => void = () => undefined;
  private preset!: HTMLSelectElement;
  private discipline!: HTMLSelectElement;
  private ability!: HTMLSelectElement;
  private maxPrice!: HTMLInputElement;
  private skiInOut!: HTMLInputElement;
  private board!: HTMLSelectElement;
  private customise!: HTMLDetailsElement;
  private conflictsEl!: HTMLElement;
  private suggestEl!: HTMLElement;
  private dismissed = new Set<string>();
  private lastNote = "";

  constructor(private readonly doc: Document, private readonly tr: Translator, private readonly options: ProfileEditorOptions = {}) {
    const categories = ALL_CATEGORIES.filter((c) => INTEREST_CATEGORIES.some((i) => i.id === c.id));
    this.priorities = new PrioritiesEditor(doc, tr, categories, { showSource: false, withNote: true });
  }

  onChange(listener: (state: ProfileState) => void): void {
    this.listener = listener;
  }

  mount(container: HTMLElement, state: ProfileState): void {
    container.replaceChildren();
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string): HTMLElementTagNameMap[K] => {
      const node = this.doc.createElement(tag);
      if (cls) node.className = cls;
      return node;
    };
    const field = (labelKey: string, control: HTMLElement): HTMLElement => {
      const label = el("label", "profile-field");
      const caption = el("span");
      caption.textContent = this.tr.t(labelKey);
      label.append(caption, control);
      return label;
    };

    this.preset = el("select");
    this.preset.add(new Option(this.tr.t("presetCustom"), ""));
    for (const p of PRESETS) this.preset.add(new Option(this.tr.t(p.labelKey), p.id));
    this.discipline = el("select");
    for (const d of DISCIPLINES) this.discipline.add(new Option(this.tr.t(disciplineKey(d)), d));
    this.ability = el("select");
    for (const a of ABILITIES) this.ability.add(new Option(this.tr.t(abilityKey(a)), a));
    const pair = el("div", "profile-pair");
    pair.append(field("labelDiscipline", this.discipline), field("labelAbility", this.ability));

    const filters = el("details", "profile-filters");
    const filtersSummary = el("summary");
    filtersSummary.textContent = this.tr.t("filtersTitle");
    this.maxPrice = el("input");
    this.maxPrice.type = "number";
    this.maxPrice.min = "0";
    this.maxPrice.step = "50";
    this.maxPrice.placeholder = this.tr.t("filterNoLimit");
    this.skiInOut = el("input");
    this.skiInOut.type = "checkbox";
    const skiLabel = el("label", "profile-check");
    const skiText = el("span");
    skiText.textContent = this.tr.t("filterSkiInOut");
    skiLabel.append(this.skiInOut, skiText);
    this.board = el("select");
    for (const b of BOARD_FILTERS) this.board.add(new Option(this.tr.t(BOARD_LABELS[b]), b));
    const filtersHint = el("p", "hint");
    filtersHint.textContent = this.tr.t("filtersHint");
    filters.append(filtersSummary, field("filterMaxPrice", this.maxPrice), skiLabel, field("filterBoard", this.board), filtersHint);

    this.customise = el("details", "profile-customise");
    const customSummary = el("summary");
    customSummary.textContent = this.tr.t("customise");
    const body = el("div", "profile-customise-body");
    this.priorities.mount(body, fullWeights(state.weights), state.note);
    const suggestRow = el("div", "profile-suggest");
    if (this.options.suggest) {
      const button = el("button");
      button.type = "button";
      button.className = "sm";
      button.textContent = this.tr.t("suggestButton");
      button.addEventListener("click", () => void this.runSuggest(button));
      const hint = el("span", "hint");
      hint.textContent = this.tr.t("suggestHint");
      suggestRow.append(button, hint);
    }
    this.suggestEl = el("div", "profile-proposal");
    this.suggestEl.setAttribute("aria-live", "polite");
    body.append(suggestRow, this.suggestEl);
    this.customise.append(customSummary, body);

    this.conflictsEl = el("div", "profile-conflicts");
    this.conflictsEl.setAttribute("aria-live", "polite");

    container.append(field("profilePreset", this.preset), pair, filters, this.customise, this.conflictsEl);
    this.write(state);
    filters.open = hasFilters(state.filters);
    this.customise.open = state.preset === "";
    this.lastNote = state.note;

    this.preset.addEventListener("change", () => this.pickPreset());
    for (const control of [this.discipline, this.ability]) control.addEventListener("change", () => this.manualChange());
    this.priorities.onChange(() => {
      const note = this.priorities.readNote();
      if (note !== this.lastNote) {
        this.lastNote = note;
        this.dismissed.clear();
      }
      this.manualChange();
    });
    for (const control of [this.maxPrice, this.skiInOut, this.board]) control.addEventListener("change", () => this.emit());
    this.renderConflicts();
  }

  read(): ProfileState {
    const maxPrice = Number.parseInt(this.maxPrice.value, 10);
    return {
      preset: this.preset.value,
      discipline: isDiscipline(this.discipline.value) ? this.discipline.value : "both",
      ability: isAbility(this.ability.value) ? this.ability.value : "intermediate",
      filters: {
        maxPrice: Number.isFinite(maxPrice) && maxPrice > 0 ? maxPrice : null,
        skiInOut: this.skiInOut.checked,
        board: (BOARD_FILTERS as readonly string[]).includes(this.board.value) ? (this.board.value as BoardFilter) : "any",
      },
      weights: this.priorities.readWeights(),
      note: this.priorities.readNote(),
    };
  }

  private write(state: ProfileState): void {
    this.preset.value = state.preset;
    this.discipline.value = state.discipline;
    this.ability.value = state.ability;
    this.maxPrice.value = state.filters.maxPrice === null ? "" : String(state.filters.maxPrice);
    this.skiInOut.checked = state.filters.skiInOut;
    this.board.value = state.filters.board;
    this.priorities.setWeights(state.weights);
  }

  private emit(): void {
    this.renderConflicts();
    this.listener(this.read());
  }

  /** A selector changed by hand: the preset no longer describes the settings. */
  private manualChange(): void {
    this.preset.value = "";
    this.emit();
  }

  private pickPreset(): void {
    const preset = findPreset(this.preset.value);
    if (!preset) {
      this.customise.open = true;
      this.emit();
      return;
    }
    this.discipline.value = preset.discipline;
    this.ability.value = preset.ability;
    this.priorities.setWeights(presetWeights(preset));
    this.customise.open = false;
    this.emit();
  }

  private conflicts(): Conflict[] {
    const state = this.read();
    return detectConflicts(state.note, state, fullWeights(state.weights)).filter((c) => !this.dismissed.has(c.id));
  }

  private renderConflicts(): void {
    this.conflictsEl.replaceChildren();
    for (const conflict of this.conflicts()) {
      const row = this.doc.createElement("div");
      row.className = "profile-conflict";
      row.setAttribute("role", "status");
      const text = this.doc.createElement("p");
      text.textContent = this.tr.t(conflict.messageKey, this.tr.t(conflict.valueKey));
      const fix = this.doc.createElement("button");
      fix.type = "button";
      fix.textContent = this.tr.t("conflictFix");
      fix.addEventListener("click", () => {
        this.apply(conflict.suggestion);
        this.manualChange();
      });
      const keep = this.doc.createElement("button");
      keep.type = "button";
      keep.className = "sm";
      keep.textContent = this.tr.t("conflictKeep");
      keep.addEventListener("click", () => {
        this.dismissed.add(conflict.id);
        this.renderConflicts();
      });
      row.append(text, fix, keep);
      this.conflictsEl.append(row);
    }
  }

  private apply(change: SuggestedSettings | Conflict["suggestion"]): void {
    if (change.discipline) this.discipline.value = change.discipline;
    if (change.ability) this.ability.value = change.ability;
    if (change.weights) this.priorities.setWeights(change.weights);
  }

  /** Shows the AI's proposal as a list of changes; nothing changes until the user presses Apply. */
  private async runSuggest(button: HTMLButtonElement): Promise<void> {
    const note = this.priorities.readNote();
    this.suggestEl.replaceChildren();
    if (note === "" || !this.options.suggest) {
      this.suggestEl.textContent = this.tr.t("suggestNeedNote");
      return;
    }
    button.disabled = true;
    this.suggestEl.textContent = this.tr.t("suggestWorking");
    try {
      const suggestion = await this.options.suggest(note);
      this.showProposal(suggestion);
    } catch (err) {
      this.suggestEl.textContent = err instanceof Error ? err.message : String(err);
    } finally {
      button.disabled = false;
    }
  }

  private showProposal(suggestion: SuggestedSettings): void {
    const current = this.read();
    const lines: string[] = [];
    if (suggestion.discipline && suggestion.discipline !== current.discipline) lines.push(`${this.tr.t("labelDiscipline")}: ${this.tr.t(disciplineKey(suggestion.discipline))}`);
    if (suggestion.ability && suggestion.ability !== current.ability) lines.push(`${this.tr.t("labelAbility")}: ${this.tr.t(abilityKey(suggestion.ability))}`);
    const level = (value: number): string => this.tr.t(WEIGHT_LEVELS.find((l) => l.value === value)?.labelKey ?? "weightOff");
    for (const category of INTEREST_CATEGORIES) {
      const proposed = suggestion.weights[category.id];
      if (proposed !== undefined && proposed !== (current.weights[category.id] ?? 0)) lines.push(`${this.tr.t(category.labelKey)}: ${level(proposed)}`);
    }
    this.suggestEl.replaceChildren();
    if (lines.length === 0) {
      this.suggestEl.textContent = this.tr.t("suggestNone");
      return;
    }
    const title = this.doc.createElement("p");
    title.textContent = this.tr.t("suggestProposal");
    const list = this.doc.createElement("ul");
    for (const line of lines) {
      const li = this.doc.createElement("li");
      li.textContent = line;
      list.append(li);
    }
    const apply = this.doc.createElement("button");
    apply.type = "button";
    apply.textContent = this.tr.t("suggestApply");
    apply.addEventListener("click", () => {
      this.apply(suggestion);
      this.suggestEl.replaceChildren();
      this.manualChange();
    });
    const cancel = this.doc.createElement("button");
    cancel.type = "button";
    cancel.className = "sm";
    cancel.textContent = this.tr.t("suggestCancel");
    cancel.addEventListener("click", () => this.suggestEl.replaceChildren());
    this.suggestEl.append(title, list, apply, cancel);
  }
}

const hasFilters = (f: Filters): boolean => f.maxPrice !== null || f.skiInOut || f.board !== "any";

/** The priorities editor only shows interest rows, so absent ids read as Off. */
function fullWeights(weights: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of INTEREST_CATEGORIES as readonly InterestCategory[]) out[c.id] = weights[c.id] ?? 0;
  return out;
}
