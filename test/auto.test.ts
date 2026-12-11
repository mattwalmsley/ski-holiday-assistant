import { describe, expect, it } from "vitest";
import { AutoAnalyseController, type AutoDeps, type AutoOutcome, type AutoStatus, type Scheduler } from "../src/auto/autoAnalyser";
import { RunTracker } from "../src/auto/runTracker";
import { SessionBudget } from "../src/auto/sessionBudget";
import type { StorageAreaLike } from "../src/settings/repository";

class FakeScheduler implements Scheduler {
  private seq = 0;
  private now = 0;
  private readonly timers = new Map<number, { at: number; fn: () => void }>();
  set(fn: () => void, ms: number): unknown {
    const id = ++this.seq;
    this.timers.set(id, { at: this.now + ms, fn });
    return id;
  }
  clear(handle: unknown): void { this.timers.delete(handle as number); }
  get pending(): number { return this.timers.size; }
  advance(ms: number): void {
    this.now += ms;
    for (const [id, t] of [...this.timers]) if (t.at <= this.now) { this.timers.delete(id); t.fn(); }
  }
  time(): number { return this.now; }
}

class MemoryArea implements StorageAreaLike {
  readonly data = new Map<string, unknown>();
  async get(key: string) { return this.data.has(key) ? { [key]: this.data.get(key) } : {}; }
  async set(items: Record<string, unknown>) { for (const [k, v] of Object.entries(items)) this.data.set(k, v); }
  async remove(key: string) { this.data.delete(key); }
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function setup(opts: { limit?: number; outcomes?: AutoOutcome[]; minGapMs?: number } = {}) {
  const scheduler = new FakeScheduler();
  const runs: Array<{ tabId: number; url: string }> = [];
  const statuses: AutoStatus[] = [];
  const outcomes = [...(opts.outcomes ?? [])];
  const release: Array<() => void> = [];
  let hold = false;
  const deps: AutoDeps = {
    run: async (tabId, url) => {
      runs.push({ tabId, url });
      if (hold) await new Promise<void>((resolve) => release.push(resolve));
      return outcomes.shift() ?? "done";
    },
    scheduler,
    budget: new SessionBudget(new MemoryArea()),
    onStatus: (s) => statuses.push(s),
    now: () => scheduler.time(),
    limit: opts.limit ?? 10,
    debounceMs: 1000,
    minGapMs: opts.minGapMs ?? 0,
  };
  const controller = new AutoAnalyseController(deps);
  return {
    controller, runs, statuses, scheduler,
    last: () => statuses[statuses.length - 1],
    holdRuns: () => { hold = true; },
    finishRun: () => { release.shift()?.(); },
  };
}

const SUN1 = "https://www.sunweb.co.uk/ski/search?offset=0";
const SUN2 = "https://www.sunweb.co.uk/ski/search?offset=10";
const SUN3 = "https://www.sunweb.co.uk/ski/search?offset=20";

async function armed(t: ReturnType<typeof setup>): Promise<void> {
  await t.controller.setEnabled(true);
  await t.controller.anchorTo(7, SUN1);
}

describe("AutoAnalyseController", () => {
  it("does nothing until it is switched on and a page has been analysed", async () => {
    const t = setup();
    t.controller.onNavigated(7, SUN2, true);
    await t.controller.setEnabled(true);
    t.controller.onNavigated(7, SUN2, true); // enabled, but nothing analysed yet
    t.scheduler.advance(5000);
    await settle();
    expect(t.runs).toEqual([]);
    expect(t.last()?.mode).toBe("idle");
  });

  it("analyses the next page of the same search once, after the debounce, using the latest URL", async () => {
    const t = setup();
    await armed(t);
    t.controller.onNavigated(7, SUN2, true);
    t.scheduler.advance(400);
    t.controller.onNavigated(7, SUN2 + "&x=1", true); // rapid second event restarts the wait
    t.controller.onNavigated(7, SUN2, true);
    t.scheduler.advance(999);
    await settle();
    expect(t.runs).toEqual([]);
    t.scheduler.advance(1);
    await settle();
    expect(t.runs).toEqual([{ tabId: 7, url: SUN2 }]);
    expect(t.last()).toMatchObject({ mode: "watching", host: "www.sunweb.co.uk", used: 1 });
    t.controller.onNavigated(7, SUN2 + "#reviews", true); // same page, only the fragment differs
    t.scheduler.advance(5000);
    await settle();
    expect(t.runs).toHaveLength(1);
  });

  it("pauses when the user goes to another site and never analyses it, even on the next sites after", async () => {
    const t = setup();
    await armed(t);
    t.controller.onNavigated(7, "https://www.google.com/search?q=crystal+ski", true);
    await settle();
    expect(t.last()).toMatchObject({ mode: "paused", reason: "left-site" });
    t.controller.onNavigated(7, "https://www.crystalski.co.uk/ski/search", true);
    t.controller.onNavigated(7, SUN2, true); // even coming back does not silently resume
    t.scheduler.advance(10_000);
    await settle();
    expect(t.runs).toEqual([]);
    expect(t.scheduler.pending).toBe(0);
    await t.controller.anchorTo(7, "https://www.crystalski.co.uk/ski/search"); // user analyses there: resumes, re-anchored
    expect(t.last()).toMatchObject({ mode: "watching", host: "www.crystalski.co.uk" });
  });

  it("cancels a pending run if the user leaves the site before the debounce ends", async () => {
    const t = setup();
    await armed(t);
    t.controller.onNavigated(7, SUN2, true);
    t.controller.onNavigated(7, "https://www.google.com/", true);
    t.scheduler.advance(5000);
    await settle();
    expect(t.runs).toEqual([]);
  });

  it("pauses on a different kind of page on the same site (e.g. a hotel or checkout page)", async () => {
    const t = setup();
    await armed(t);
    t.controller.onNavigated(7, "https://www.sunweb.co.uk/checkout/pay", true);
    await settle();
    expect(t.last()).toMatchObject({ mode: "paused", reason: "left-results" });
  });

  it("ignores other tabs and tabs that are not visible", async () => {
    const t = setup();
    await armed(t);
    t.controller.onNavigated(99, SUN2, true);
    t.controller.onNavigated(7, SUN2, false);
    t.scheduler.advance(5000);
    await settle();
    expect(t.runs).toEqual([]);
    expect(t.last()?.mode).toBe("watching");
  });

  it("stops at the session limit and says why", async () => {
    const t = setup({ limit: 1 });
    await armed(t);
    t.controller.onNavigated(7, SUN2, true);
    t.scheduler.advance(1000);
    await settle();
    t.controller.onNavigated(7, SUN3, true);
    t.scheduler.advance(1000);
    await settle();
    expect(t.runs).toHaveLength(1);
    expect(t.last()).toMatchObject({ mode: "paused", reason: "limit", used: 1, limit: 1 });
  });

  it("pauses instead of retrying when a run finds no listings or fails", async () => {
    for (const [outcome, reason] of [["no-listings", "no-listings"], ["error", "error"], ["no-access", "no-access"]] as const) {
      const t = setup({ outcomes: [outcome] });
      await armed(t);
      t.controller.onNavigated(7, SUN2, true);
      t.scheduler.advance(1000);
      await settle();
      t.scheduler.advance(20_000);
      await settle();
      expect(t.runs).toHaveLength(1);
      expect(t.last()).toMatchObject({ mode: "paused", reason });
    }
  });

  it("discards a stale result and re-runs once for the page the user is on now", async () => {
    const t = setup({ outcomes: ["stale", "done"] });
    await armed(t);
    t.controller.onNavigated(7, SUN2, true);
    t.scheduler.advance(1000);
    await settle();
    expect(t.runs).toEqual([{ tabId: 7, url: SUN2 }]);
    // the run returned "stale" and the tab has moved on to SUN3 meanwhile
    t.controller.onNavigated(7, SUN3, true);
    t.scheduler.advance(1000);
    await settle();
    expect(t.runs.map((r) => r.url)).toEqual([SUN2, SUN3]);
  });

  it("never overlaps runs: a navigation during a run is analysed after it, not alongside", async () => {
    const t = setup();
    t.holdRuns();
    await armed(t);
    t.controller.onNavigated(7, SUN2, true);
    t.scheduler.advance(1000);
    await settle();
    t.controller.onNavigated(7, SUN3, true);
    t.scheduler.advance(1000);
    await settle();
    expect(t.runs).toHaveLength(1); // still waiting on the first
    t.finishRun();
    await settle();
    t.scheduler.advance(1000);
    await settle();
    expect(t.runs.map((r) => r.url)).toEqual([SUN2, SUN3]);
    t.finishRun();
    await settle();
  });

  it("keeps a minimum gap between runs", async () => {
    const t = setup({ minGapMs: 5000 });
    await armed(t);
    t.controller.onNavigated(7, SUN2, true);
    t.scheduler.advance(1000);
    await settle();
    t.controller.onNavigated(7, SUN3, true);
    t.scheduler.advance(1000);
    await settle();
    expect(t.runs).toHaveLength(1);
    t.scheduler.advance(4000);
    await settle();
    expect(t.runs).toHaveLength(2);
  });

  it("keeps the spent budget when the saved state is restored, but a user re-ticking starts fresh", async () => {
    const t = setup({ limit: 1 });
    await armed(t);
    t.controller.onNavigated(7, SUN2, true);
    t.scheduler.advance(1000);
    await settle();
    await t.controller.setEnabled(true, false); // panel reopened
    await t.controller.anchorTo(7, SUN2);
    expect(t.last()?.used).toBe(1);
    await t.controller.setEnabled(true); // user ticks the box again
    expect(t.last()?.used).toBe(0);
  });

  it("forgets everything when switched off or when the tab closes", async () => {
    const t = setup();
    await armed(t);
    t.controller.onNavigated(7, SUN2, true);
    await t.controller.setEnabled(false);
    t.scheduler.advance(5000);
    await settle();
    expect(t.runs).toEqual([]);
    await armed(t);
    t.controller.tabClosed(7);
    t.controller.onNavigated(7, SUN2, true);
    t.scheduler.advance(5000);
    await settle();
    expect(t.runs).toEqual([]);
  });
});

describe("RunTracker", () => {
  it("accepts only the latest run, and only while the tab is still on the page it started on", () => {
    const tracker = new RunTracker();
    const first = tracker.begin(1, SUN1);
    expect(tracker.accepts(first, SUN1 + "#top")).toBe(true);
    expect(tracker.accepts(first, SUN2)).toBe(false); // the tab moved on: results belong to another page
    expect(tracker.accepts(first, "https://www.crystalski.co.uk/ski/search")).toBe(false);
    expect(tracker.accepts(first, null)).toBe(false); // tab closed
    const second = tracker.begin(1, SUN2);
    expect(tracker.accepts(first, SUN1)).toBe(false); // superseded by a newer run
    expect(tracker.accepts(second, SUN2)).toBe(true);
    expect(second.host).toBe("www.sunweb.co.uk");
  });
});

describe("SessionBudget", () => {
  it("counts and resets", async () => {
    const budget = new SessionBudget(new MemoryArea());
    await budget.add();
    await budget.add();
    expect(await budget.used()).toBe(2);
    await budget.reset();
    expect(await budget.used()).toBe(0);
  });
});
