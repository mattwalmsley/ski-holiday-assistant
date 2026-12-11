import { SchemaCache } from "../schema/cache";
import { hostOf, normaliseUrl } from "./runTracker";

export type PauseReason = "left-site" | "left-results" | "no-listings" | "no-access" | "limit" | "error";
export type AutoOutcome = "done" | "stale" | "no-listings" | "no-access" | "error";

export interface AutoStatus {
  readonly enabled: boolean;
  readonly mode: "idle" | "watching" | "waiting" | "running" | "paused";
  readonly reason?: PauseReason;
  readonly host?: string;
  readonly used: number;
  readonly limit: number;
}

export interface Scheduler {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface SpendBudget {
  used(): Promise<number>;
  add(): Promise<void>;
  reset(): Promise<void>;
}

export interface AutoDeps {
  /** Runs one analysis of the tab at `url`; must report "stale" if the result was discarded. */
  readonly run: (tabId: number, url: string) => Promise<AutoOutcome>;
  readonly scheduler: Scheduler;
  readonly budget: SpendBudget;
  readonly onStatus: (status: AutoStatus) => void;
  readonly now: () => number;
  readonly limit: number;
  readonly debounceMs: number;
  readonly minGapMs: number;
}

interface Anchor {
  readonly tabId: number;
  readonly host: string;
  readonly pathKey: string;
  /** The URL whose results are currently shown. */
  url: string;
}

/**
 * Keeps the results in step with the user's paging, but only on the page they analysed:
 *  - anchored to one tab, one host and one kind of page (host + normalised path);
 *  - any other site or page type pauses it, and it stays paused until the user analyses again;
 *  - navigation is debounced, runs never overlap, and failures pause instead of retrying;
 *  - every attempt counts against a per-session budget.
 */
export class AutoAnalyseController {
  private enabled = false;
  private anchor: Anchor | null = null;
  private timer: unknown = null;
  private running = false;
  private latestUrl: string | null = null;
  private lastRunAt = Number.NEGATIVE_INFINITY;
  private paused: { reason: PauseReason; host?: string } | null = null;

  constructor(private readonly deps: AutoDeps) {}

  /** `freshBudget`: a user ticking the box is a fresh start; restoring the saved state on reopen is not. */
  async setEnabled(on: boolean, freshBudget = true): Promise<void> {
    this.enabled = on;
    this.cancelTimer();
    this.paused = null;
    if (on && freshBudget) await this.deps.budget.reset();
    if (!on) this.anchor = null;
    await this.publish();
  }

  /** Call after every successful analysis the user triggered (or an auto one). */
  async anchorTo(tabId: number, url: string): Promise<void> {
    const host = hostOf(url);
    if (!host) return;
    this.paused = null;
    this.anchor = { tabId, host, pathKey: pathKeyOf(url), url: normaliseUrl(url) };
    this.latestUrl = this.anchor.url;
    await this.publish();
  }

  tabClosed(tabId: number): void {
    if (this.anchor?.tabId !== tabId) return;
    this.cancelTimer();
    this.anchor = null;
    void this.publish();
  }

  /** A tab changed URL or finished loading. Only the anchored, visible tab matters. */
  onNavigated(tabId: number, url: string | undefined, tabActive: boolean): void {
    const anchor = this.anchor;
    if (!this.enabled || !anchor || tabId !== anchor.tabId || !url) return;
    const host = hostOf(url);
    if (host !== anchor.host) return this.pause("left-site", anchor.host);
    if (pathKeyOf(url) !== anchor.pathKey) return this.pause("left-results", anchor.host);
    const next = normaliseUrl(url);
    this.latestUrl = next;
    if (next === anchor.url || !tabActive) return;
    this.cancelTimer();
    this.timer = this.deps.scheduler.set(() => void this.fire(), this.deps.debounceMs);
    void this.publish("waiting");
  }

  private async fire(): Promise<void> {
    this.timer = null;
    const anchor = this.anchor;
    const target = this.latestUrl;
    if (!this.enabled || !anchor || target === null || target === anchor.url) return;
    if (this.running) return; // the running job re-checks when it finishes
    const wait = this.deps.minGapMs - (this.deps.now() - this.lastRunAt);
    if (wait > 0) {
      this.timer = this.deps.scheduler.set(() => void this.fire(), wait);
      return;
    }
    if ((await this.deps.budget.used()) >= this.deps.limit) return this.pause("limit", anchor.host);

    this.running = true;
    this.lastRunAt = this.deps.now();
    await this.deps.budget.add(); // counts attempts, so failures can't drain credit either
    await this.publish("running");
    let outcome: AutoOutcome;
    try {
      outcome = await this.deps.run(anchor.tabId, target);
    } catch {
      outcome = "error";
    }
    this.running = false;
    if (this.anchor !== anchor || !this.enabled) return; // user re-anchored or switched it off meanwhile

    if (outcome === "done") anchor.url = target;
    else if (outcome !== "stale") return this.pause(outcome === "no-listings" || outcome === "no-access" ? outcome : "error", anchor.host);

    if (this.latestUrl !== null && this.latestUrl !== anchor.url) {
      this.timer = this.deps.scheduler.set(() => void this.fire(), this.deps.debounceMs);
      await this.publish("waiting");
    } else {
      await this.publish();
    }
  }

  private pause(reason: PauseReason, host: string): void {
    this.cancelTimer();
    this.anchor = null;
    this.paused = { reason, host };
    void this.publish();
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.deps.scheduler.clear(this.timer);
    this.timer = null;
  }

  private async publish(override?: "waiting" | "running"): Promise<void> {
    const used = await this.deps.budget.used();
    const base = { enabled: this.enabled, used, limit: this.deps.limit };
    if (!this.enabled) return this.deps.onStatus({ ...base, mode: "idle" });
    if (this.paused) return this.deps.onStatus({ ...base, mode: "paused", reason: this.paused.reason, ...(this.paused.host ? { host: this.paused.host } : {}) });
    if (!this.anchor) return this.deps.onStatus({ ...base, mode: "idle" });
    this.deps.onStatus({ ...base, mode: override ?? "watching", host: this.anchor.host });
  }
}

/** "Same kind of page": host is compared separately; this is the first path segments, ids collapsed. */
function pathKeyOf(url: string): string {
  try {
    return SchemaCache.pathKey(new URL(url).pathname);
  } catch {
    return "";
  }
}
