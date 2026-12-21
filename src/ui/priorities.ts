import { cleanNote, MAX_NOTE_LENGTH } from "../compare/interests";
import { WEIGHT_LEVELS, type CategoryDef, type Weights } from "../compare/ratings";
import type { Translator } from "../i18n/translator";

export interface PrioritiesOptions {
  /** Show where each rating comes from under its name (Settings does, the compact panel doesn't). */
  readonly showSource: boolean;
  /** Add the free-text "what matters to me" field. */
  readonly withNote: boolean;
}

/**
 * Off/Low/Normal/High rows for a list of rating categories, plus an optional free-text note.
 * One class for the Settings page and the side panel, so both stay in step.
 */
export class PrioritiesEditor {
  private readonly selects = new Map<string, HTMLSelectElement>();
  private note: HTMLTextAreaElement | null = null;
  private listener: () => void = () => undefined;

  constructor(
    private readonly doc: Document,
    private readonly translator: Translator,
    private readonly categories: readonly CategoryDef[],
    private readonly options: PrioritiesOptions,
  ) {}

  /** Called whenever a weight changes or the note field loses focus. */
  onChange(listener: () => void): void {
    this.listener = listener;
  }

  mount(container: HTMLElement, weights: Weights, note: string): void {
    container.replaceChildren();
    this.selects.clear();
    for (const category of this.categories) {
      const row = this.doc.createElement("label");
      row.className = "weight";
      const text = this.doc.createElement("span");
      text.textContent = this.translator.t(category.labelKey);
      if (this.options.showSource) {
        const hint = this.doc.createElement("span");
        hint.className = "hint";
        hint.textContent = this.translator.t(category.sourceKey);
        text.append(this.doc.createElement("br"), hint);
      }
      const select = this.doc.createElement("select");
      for (const level of WEIGHT_LEVELS) select.add(new Option(this.translator.t(level.labelKey), String(level.value)));
      select.value = String(weights[category.id] ?? 0);
      select.addEventListener("change", () => this.listener());
      this.selects.set(category.id, select);
      row.append(text, select);
      container.append(row);
    }
    if (this.options.withNote) container.append(this.noteField(note));
  }

  /** Sets the rows to these weights without firing the change listener (ids not shown are ignored). */
  setWeights(weights: Readonly<Record<string, number>>): void {
    for (const [id, select] of this.selects) if (weights[id] !== undefined) select.value = String(weights[id]);
  }

  setNote(note: string): void {
    if (this.note) this.note.value = note;
  }

  readWeights(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [id, select] of this.selects) out[id] = Number.parseInt(select.value, 10);
    return out;
  }

  readNote(): string {
    return cleanNote(this.note?.value ?? "");
  }

  private noteField(initial: string): HTMLElement {
    const wrap = this.doc.createElement("div");
    wrap.className = "note-field";
    const label = this.doc.createElement("label");
    const caption = this.doc.createElement("span");
    caption.textContent = this.translator.t("labelNote");
    const area = this.doc.createElement("textarea");
    area.rows = 2;
    area.maxLength = MAX_NOTE_LENGTH;
    area.placeholder = this.translator.t("notePlaceholder");
    area.value = initial;
    area.addEventListener("change", () => this.listener());
    label.append(caption, area);
    const hint = this.doc.createElement("span");
    hint.className = "hint";
    hint.textContent = this.translator.t("noteHint", MAX_NOTE_LENGTH);
    wrap.append(label, hint);
    this.note = area;
    return wrap;
  }
}
