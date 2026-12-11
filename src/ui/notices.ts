import type { Translator } from "../i18n/translator";
import type { ReportNotice } from "../types";

/** The notices for the analysis on screen. Tied to that analysis: replaced or cleared when it changes. */
export class NoticeBoard {
  private items: readonly ReportNotice[] = [];
  private listener: () => void = () => undefined;

  onChange(listener: () => void): void {
    this.listener = listener;
  }

  get all(): readonly ReportNotice[] {
    return this.items;
  }

  get count(): number {
    return this.items.length;
  }

  /** Page indexes still missing a rating, from every notice that offers a retry. */
  get retryIndexes(): number[] {
    return [...new Set(this.items.flatMap((n) => n.retryIndexes ?? []))].sort((a, b) => a - b);
  }

  set(items: readonly ReportNotice[]): void {
    this.items = items;
    this.listener();
  }

  dismiss(id: string): void {
    this.items = this.items.filter((n) => n.id !== id);
    this.listener();
  }

  clear(): void {
    if (this.items.length === 0) return;
    this.items = [];
    this.listener();
  }
}

export interface NoticesElements {
  readonly box: HTMLDetailsElement;
  readonly count: HTMLElement;
  readonly list: HTMLElement;
  readonly clearButton: HTMLButtonElement;
  readonly retryButton: HTMLButtonElement;
  /** Visually hidden polite live region: announces that notices arrived without opening the section. */
  readonly live: HTMLElement;
}

/** Draws a NoticeBoard as one collapsed "Notices (n)" section: each item dismissable, plus Clear all and Retry. */
export class NoticesView {
  private announced = 0;

  constructor(
    private readonly doc: Document,
    private readonly translator: () => Translator,
    private readonly board: NoticeBoard,
    private readonly els: NoticesElements,
  ) {
    board.onChange(() => this.render());
    els.clearButton.addEventListener("click", () => board.clear());
  }

  render(): void {
    const { box, count, list, retryButton, live } = this.els;
    const tr = this.translator();
    box.hidden = this.board.count === 0;
    count.textContent = String(this.board.count);
    count.setAttribute("aria-label", tr.t("noticesCountLabel", this.board.count));
    list.replaceChildren(...this.board.all.map((notice) => this.item(notice, tr)));
    retryButton.hidden = this.board.retryIndexes.length === 0;
    // Tell screen readers when something new arrived; never steal focus or open the section.
    if (this.board.count > this.announced) live.textContent = tr.t("noticesCountLabel", this.board.count);
    this.announced = this.board.count;
  }

  private item(notice: ReportNotice, tr: Translator): HTMLElement {
    const li = this.doc.createElement("li");
    li.className = `notice ${notice.severity}`;
    const text = this.doc.createElement("span");
    text.className = "notice-text";
    text.textContent = notice.text; // text only: it can contain page-derived names
    const dismiss = this.doc.createElement("button");
    dismiss.type = "button";
    dismiss.className = "icon notice-dismiss";
    dismiss.textContent = "×";
    dismiss.title = tr.t("noticeDismiss");
    dismiss.setAttribute("aria-label", tr.t("noticeDismiss"));
    dismiss.addEventListener("click", () => this.board.dismiss(notice.id));
    li.append(text, dismiss);
    return li;
  }
}
