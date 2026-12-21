import { beforeEach, describe, expect, it } from "vitest";
import { Toast, type ToastTimer } from "../src/ui/toast";

class ManualTimer implements ToastTimer {
  private next = 1;
  readonly pending = new Map<number, () => void>();
  set(fn: () => void): number { const id = this.next++; this.pending.set(id, fn); return id; }
  clear(id: number): void { this.pending.delete(id); }
  fire(): void { for (const [id, fn] of [...this.pending]) { this.pending.delete(id); fn(); } }
}

describe("Toast", () => {
  beforeEach(() => { document.body.innerHTML = ""; });

  it("shows one polite live region with an icon and the text, then hides itself", () => {
    const timer = new ManualTimer();
    const toast = new Toast(document, timer);
    toast.show("Copied");
    const node = document.querySelector<HTMLElement>(".toast");
    expect(node?.getAttribute("role")).toBe("status");
    expect(node?.getAttribute("aria-live")).toBe("polite");
    expect(node?.textContent).toBe("Copied");
    expect(node?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(node?.hidden).toBe(false);
    timer.fire();
    expect(node?.hidden).toBe(true);
  });

  it("reuses the same node and restarts the timer for a second message", () => {
    const timer = new ManualTimer();
    const toast = new Toast(document, timer);
    toast.show("Pinned");
    toast.show("<b>Removed</b>", "info");
    expect(document.querySelectorAll(".toast")).toHaveLength(1);
    expect(timer.pending.size).toBe(1);
    const node = document.querySelector<HTMLElement>(".toast");
    expect(node?.textContent).toBe("<b>Removed</b>"); // text, never parsed as HTML
    expect(node?.dataset["kind"]).toBe("info");
  });
});
