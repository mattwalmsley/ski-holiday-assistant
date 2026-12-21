import { iconSvg, type IconName } from "./icons";

export type ToastKind = "success" | "info";

/** Injected so tests can run the timer by hand. */
export interface ToastTimer {
  set(fn: () => void, ms: number): number;
  clear(id: number): void;
}

const browserTimer: ToastTimer = {
  set: (fn, ms) => window.setTimeout(fn, ms),
  clear: (id) => window.clearTimeout(id),
};

const ICON: Readonly<Record<ToastKind, IconName>> = { success: "check", info: "help" };

/**
 * A short confirmation ("Copied", "Pinned") that floats at the bottom of the panel and fades out by itself.
 * One live region, reused, so screen readers announce each message once and nothing piles up.
 * The text goes in with textContent only.
 */
export class Toast {
  private node: HTMLElement | null = null;
  private timer: number | null = null;

  constructor(
    private readonly doc: Document,
    private readonly timerApi: ToastTimer = browserTimer,
    private readonly durationMs = 2200,
  ) {}

  show(text: string, kind: ToastKind = "success"): void {
    const node = this.ensure();
    const label = this.doc.createElement("span");
    label.textContent = text;
    node.replaceChildren(iconSvg(ICON[kind], 16), label);
    node.dataset["kind"] = kind;
    // Restart the entrance animation when a second message replaces the first.
    node.classList.remove("show");
    void node.offsetWidth;
    node.classList.add("show");
    node.hidden = false;
    if (this.timer !== null) this.timerApi.clear(this.timer);
    this.timer = this.timerApi.set(() => this.hide(), this.durationMs);
  }

  hide(): void {
    this.timer = null;
    if (!this.node) return;
    this.node.classList.remove("show");
    this.node.hidden = true;
  }

  private ensure(): HTMLElement {
    if (this.node) return this.node;
    const node = this.doc.createElement("div");
    node.className = "toast";
    node.setAttribute("role", "status");
    node.setAttribute("aria-live", "polite");
    node.hidden = true;
    this.doc.body.append(node);
    this.node = node;
    return node;
  }
}
