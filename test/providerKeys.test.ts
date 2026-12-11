import { describe, expect, it } from "vitest";
import { englishTranslator } from "../src/i18n/english";
import { guessKeyProvider, KeyChecker, keyBelongsElsewhere, type KeyCheckResult } from "../src/llm/keyCheck";
import { createModelLister } from "../src/llm/models/listers";
import type { ListerConfig } from "../src/llm/models/types";
import { KeyFieldController, ProviderDrafts, type KeyFieldState, type Timer } from "../src/options/providerKeys";
import { ChromeSettingsRepository, parseBook, type StorageAreaLike } from "../src/settings/repository";
import { DomKeyStatusView, problemText } from "../src/ui/keyStatus";
import type { ProviderId } from "../src/types";
import type { Fetcher } from "../src/util";

class MemoryArea implements StorageAreaLike {
  readonly data = new Map<string, unknown>();
  async get(key: string) { return this.data.has(key) ? { [key]: this.data.get(key) } : {}; }
  async set(items: Record<string, unknown>) { for (const [k, v] of Object.entries(items)) this.data.set(k, structuredClone(v)); }
  async remove(key: string) { this.data.delete(key); }
}

const GEMINI_KEY = "AIzaSyD-fake-gemini-key-0123456789";
const OPENAI_KEY = "sk-proj-fake-openai-key";
const ANTHROPIC_KEY = "sk-ant-api03-fake";
const DEEPSEEK_KEY = "sk-fakedeepseek";

describe("per-provider settings storage", () => {
  it("migrates the old single key to the provider it was saved for, without losing it", async () => {
    const local = new MemoryArea();
    await local.set({ settings: { provider: "gemini", apiKey: GEMINI_KEY, model: "gemini-2.0-flash" } });
    const repo = new ChromeSettingsRepository(local, null, async () => false);
    expect(await repo.load()).toEqual({ provider: "gemini", apiKey: GEMINI_KEY, model: "gemini-2.0-flash" });
    const book = await repo.loadBook();
    expect(book?.entries).toEqual({ gemini: { apiKey: GEMINI_KEY, model: "gemini-2.0-flash" } });
    expect(book?.entries.openai).toBeUndefined();
  });

  it("keeps each provider's own key, model and base URL, and loads only the active one", async () => {
    const local = new MemoryArea();
    const repo = new ChromeSettingsRepository(local, null, async () => false);
    await repo.saveBook({
      active: "openai",
      entries: {
        gemini: { apiKey: GEMINI_KEY, model: "gemini-2.0-flash" },
        openai: { apiKey: OPENAI_KEY, model: "gpt-4o" },
        custom: { apiKey: "local", model: "llama3", baseUrl: "http://localhost:11434/v1" },
      },
    });
    expect(await repo.load()).toEqual({ provider: "openai", apiKey: OPENAI_KEY, model: "gpt-4o" });
    await repo.saveBook({ ...(await repo.loadBook())!, active: "gemini" });
    expect(await repo.load()).toEqual({ provider: "gemini", apiKey: GEMINI_KEY, model: "gemini-2.0-flash" });
    await repo.saveBook({ ...(await repo.loadBook())!, active: "custom" });
    expect(await repo.load()).toEqual({ provider: "custom", apiKey: "local", model: "llama3", baseUrl: "http://localhost:11434/v1" });
  });

  it("returns null when the active provider has no key, rather than another provider's", async () => {
    const local = new MemoryArea();
    const repo = new ChromeSettingsRepository(local, null, async () => false);
    await repo.saveBook({ active: "anthropic", entries: { gemini: { apiKey: GEMINI_KEY, model: "" } } });
    expect(await repo.load()).toBeNull();
  });

  it("save() of one provider keeps the others", async () => {
    const repo = new ChromeSettingsRepository(new MemoryArea(), null, async () => false);
    await repo.save({ provider: "gemini", apiKey: GEMINI_KEY, model: "" });
    await repo.save({ provider: "openai", apiKey: OPENAI_KEY, model: "gpt-4o" });
    expect((await repo.loadBook())?.entries.gemini?.apiKey).toBe(GEMINI_KEY);
    expect(await repo.load()).toMatchObject({ provider: "openai", apiKey: OPENAI_KEY });
  });

  it("backs up every provider's entry to the account and restores them after a reinstall", async () => {
    const local = new MemoryArea(), sync = new MemoryArea();
    await new ChromeSettingsRepository(local, sync, async () => true).saveBook({
      active: "openai",
      entries: { gemini: { apiKey: GEMINI_KEY, model: "" }, openai: { apiKey: OPENAI_KEY, model: "" } },
    });
    local.data.clear();
    const restored = await new ChromeSettingsRepository(local, sync, async () => true).loadBook();
    expect(restored?.entries.gemini?.apiKey).toBe(GEMINI_KEY);
    expect(restored?.entries.openai?.apiKey).toBe(OPENAI_KEY);
    await new ChromeSettingsRepository(local, sync, async () => false).saveBook(restored!);
    expect(sync.data.has("settings")).toBe(false);
  });

  it("drops a base URL on non-custom providers and ignores unknown providers", () => {
    const book = parseBook({ provider: "openai", providers: { openai: { apiKey: "k", model: "", baseUrl: "https://x" }, nope: { apiKey: "z" } } });
    expect(book?.entries).toEqual({ openai: { apiKey: "k", model: "", baseUrl: "https://x" } });
    expect(parseBook({ provider: "nope", providers: {} })).toBeNull();
  });
});

describe("ProviderDrafts (switching provider in the form)", () => {
  it("shows each provider's own key and remembers unsaved edits when switching back", () => {
    const drafts = new ProviderDrafts({ active: "gemini", entries: { gemini: { apiKey: GEMINI_KEY, model: "" } } });
    expect(drafts.get("openai").apiKey).toBe("");
    drafts.set("openai", { apiKey: ` ${OPENAI_KEY} `, model: "gpt-4o", baseUrl: "https://ignored" });
    expect(drafts.get("gemini").apiKey).toBe(GEMINI_KEY);
    expect(drafts.get("openai")).toEqual({ apiKey: OPENAI_KEY, model: "gpt-4o" });
    expect(drafts.toBook("openai").active).toBe("openai");
  });
});

describe("key prefixes", () => {
  it("recognises distinctive key shapes", () => {
    expect(guessKeyProvider(GEMINI_KEY)).toBe("gemini");
    expect(guessKeyProvider(ANTHROPIC_KEY)).toBe("anthropic");
    expect(guessKeyProvider(OPENAI_KEY)).toBe("openai");
    expect(guessKeyProvider(DEEPSEEK_KEY)).toBeNull();
  });

  it("flags a key pasted under the wrong provider, but never for custom endpoints", () => {
    expect(keyBelongsElsewhere("openai", GEMINI_KEY)).toBe("gemini");
    expect(keyBelongsElsewhere("gemini", OPENAI_KEY)).toBe("openai");
    expect(keyBelongsElsewhere("anthropic", DEEPSEEK_KEY)).toBe("unknown");
    expect(keyBelongsElsewhere("gemini", DEEPSEEK_KEY)).toBe("unknown");
    expect(keyBelongsElsewhere("deepseek", ANTHROPIC_KEY)).toBe("anthropic");
    expect(keyBelongsElsewhere("deepseek", DEEPSEEK_KEY)).toBeNull();
    expect(keyBelongsElsewhere("openai", DEEPSEEK_KEY)).toBeNull();
    expect(keyBelongsElsewhere("custom", ANTHROPIC_KEY)).toBeNull();
  });
});

/** A fetcher that records every call and answers with `respond`. */
function fakeFetcher(respond: (url: string) => Response | Error): { fetcher: Fetcher; calls: Array<{ url: string; headers: Record<string, string> }> } {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetcher: Fetcher = async (url, init) => {
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    const r = respond(url);
    if (r instanceof Error) throw r;
    return r;
  };
  return { fetcher, calls };
}

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const noWait = { maxAttempts: 2, baseDelayMs: 1, sleep: async () => undefined };

const MODEL_LISTS: Record<Exclude<ProviderId, "custom">, unknown> = {
  openai: { data: [{ id: "gpt-4o" }, { id: "text-embedding-3-small" }] },
  deepseek: { data: [{ id: "deepseek-flash" }] },
  anthropic: { data: [{ id: "claude-sonnet-5-5", display_name: "Claude Sonnet 5.5" }], has_more: false },
  gemini: { models: [{ name: "models/gemini-2.0-flash", supportedGenerationMethods: ["generateContent"] }] },
};
const KEYS: Record<Exclude<ProviderId, "custom">, string> = { openai: OPENAI_KEY, deepseek: DEEPSEEK_KEY, anthropic: ANTHROPIC_KEY, gemini: GEMINI_KEY };
const HOSTS: Record<Exclude<ProviderId, "custom">, string> = {
  openai: "api.openai.com", deepseek: "api.deepseek.com", anthropic: "api.anthropic.com", gemini: "generativelanguage.googleapis.com",
};

describe("KeyChecker with fake fetchers", () => {
  const providers = Object.keys(MODEL_LISTS) as Array<Exclude<ProviderId, "custom">>;

  it.each(providers)("%s: accepts a working key, sending it only to that provider's host", async (id) => {
    const { fetcher, calls } = fakeFetcher(() => json(MODEL_LISTS[id]));
    const result = await new KeyChecker((c) => createModelLister(c, fetcher), noWait).check({ provider: id, apiKey: KEYS[id] });
    expect(result.ok).toBe(true);
    expect(result.ok && result.models.length).toBe(1);
    expect(calls).toHaveLength(1);
    expect(new URL(calls[0]!.url).host).toBe(HOSTS[id]);
    expect(JSON.stringify(result)).not.toContain(KEYS[id]);
  });

  it.each(providers)("%s: rejects a bad key as invalid", async (id) => {
    const status = id === "gemini" ? 400 : 401; // Gemini answers API_KEY_INVALID with 400
    const { fetcher } = fakeFetcher(() => json({ error: { message: `bad key ${KEYS[id]}` } }, status));
    const result = await new KeyChecker((c) => createModelLister(c, fetcher), noWait).check({ provider: id, apiKey: KEYS[id] });
    expect(result).toEqual({ ok: false, problem: "invalid", status });
    expect(JSON.stringify(result)).not.toContain(KEYS[id]);
  });

  it.each(providers)("%s: reports a network error after one retry", async (id) => {
    const { fetcher, calls } = fakeFetcher(() => new TypeError("Failed to fetch"));
    const result = await new KeyChecker((c) => createModelLister(c, fetcher), noWait).check({ provider: id, apiKey: KEYS[id] });
    expect(result).toEqual({ ok: false, problem: "network" });
    expect(calls).toHaveLength(2);
  });

  it.each([
    [403, "forbidden"],
    [402, "quota"],
    [429, "quota"],
    [503, "server"],
    [418, "other"],
  ] as const)("maps HTTP %i to %s", async (status, problem) => {
    const { fetcher } = fakeFetcher(() => json({}, status));
    const result = await new KeyChecker((c) => createModelLister(c, fetcher), noWait).check({ provider: "openai", apiKey: OPENAI_KEY });
    expect(result).toMatchObject({ ok: false, problem, status });
  });

  it("recovers from a one-off server error", async () => {
    let n = 0;
    const { fetcher } = fakeFetcher(() => (++n === 1 ? json({}, 500) : json(MODEL_LISTS.deepseek)));
    expect((await new KeyChecker((c) => createModelLister(c, fetcher), noWait).check({ provider: "deepseek", apiKey: DEEPSEEK_KEY })).ok).toBe(true);
  });

  it("never sends a key to the wrong provider", async () => {
    const { fetcher, calls } = fakeFetcher(() => json(MODEL_LISTS.openai));
    const result = await new KeyChecker((c) => createModelLister(c, fetcher), noWait).check({ provider: "openai", apiKey: GEMINI_KEY });
    expect(result).toEqual({ ok: false, problem: "wrongProvider", looksLike: "gemini" });
    expect(calls).toHaveLength(0);
  });

  it("does not call anything without a key, or for a custom provider without a base URL", async () => {
    const { fetcher, calls } = fakeFetcher(() => json({}));
    const checker = new KeyChecker((c) => createModelLister(c, fetcher), noWait);
    expect(await checker.check({ provider: "gemini", apiKey: "  " })).toEqual({ ok: false, problem: "empty" });
    expect(await checker.check({ provider: "custom", apiKey: "x" })).toEqual({ ok: false, problem: "needsBaseUrl" });
    expect(calls).toHaveLength(0);
  });

  it("checks a custom endpoint at its base URL", async () => {
    const { fetcher, calls } = fakeFetcher(() => json({ data: [{ id: "llama3" }] }));
    const result = await new KeyChecker((c) => createModelLister(c, fetcher), noWait).check({ provider: "custom", apiKey: "k", baseUrl: "http://localhost:11434/v1/" });
    expect(result.ok).toBe(true);
    expect(calls[0]?.url).toBe("http://localhost:11434/v1/models");
  });
});

class ManualTimer implements Timer {
  private next = 1;
  readonly jobs = new Map<number, () => void>();
  set(fn: () => void): number { const id = this.next++; this.jobs.set(id, fn); return id; }
  clear(id: number): void { this.jobs.delete(id); }
  flush(): void { const fns = [...this.jobs.values()]; this.jobs.clear(); fns.forEach((f) => f()); }
}

class RecordingView { readonly states: KeyFieldState[] = []; render(s: KeyFieldState): void { this.states.push(s); } }

const cfg = (apiKey: string, provider: ProviderId = "openai"): ListerConfig => ({ provider, apiKey });
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("KeyFieldController", () => {
  it("debounces: only the last pasted key is checked", async () => {
    const checked: string[] = [];
    const view = new RecordingView(), timer = new ManualTimer();
    const field = new KeyFieldController({ check: async (c) => { checked.push(c.apiKey); return { ok: true, models: [] }; } }, view, timer, 500);
    field.schedule(cfg("sk-a"));
    field.schedule(cfg("sk-b"));
    expect(timer.jobs.size).toBe(1);
    timer.flush();
    await settle();
    expect(checked).toEqual(["sk-b"]);
    expect(view.states).toEqual([{ kind: "checking" }, { kind: "ok", models: 0 }]);
  });

  it("drops a slow answer for a key that has since changed", async () => {
    let release: (r: KeyCheckResult) => void = () => undefined;
    const view = new RecordingView();
    const field = new KeyFieldController({ check: () => new Promise((r) => { release = r; }) }, view, new ManualTimer());
    const first = field.checkNow(cfg("sk-old"));
    field.reset(); // e.g. provider switched
    release({ ok: false, problem: "invalid", status: 401 });
    await first;
    expect(view.states.at(-1)).toEqual({ kind: "idle" });
  });

  it("does not re-check an unchanged key on blur, but does when forced", async () => {
    let n = 0;
    const field = new KeyFieldController({ check: async () => { n++; return { ok: true, models: [] }; } }, new RecordingView(), new ManualTimer());
    await field.checkNow(cfg("sk-a"), false);
    await field.checkNow(cfg("sk-a"), false);
    await field.checkNow(cfg("sk-a"), true);
    expect(n).toBe(2);
  });

  it("reports failures with their reason and passes models on success", async () => {
    const view = new RecordingView();
    const got: number[] = [];
    const field = new KeyFieldController(
      { check: async (c) => (c.apiKey === "good" ? { ok: true, models: [{ id: "m", label: "m" }] } : { ok: false, problem: "quota", status: 429 }) },
      view, new ManualTimer(), 0, (_c, models) => got.push(models.length),
    );
    await field.checkNow(cfg("bad"));
    expect(view.states.at(-1)).toEqual({ kind: "bad", problem: "quota", status: 429 });
    await field.checkNow(cfg("good"));
    expect(view.states.at(-1)).toEqual({ kind: "ok", models: 1 });
    expect(got).toEqual([1]);
  });
});

describe("DomKeyStatusView", () => {
  const t = (key: string, ...subs: ReadonlyArray<string | number>) => englishTranslator().t(key, ...subs);

  it("shows an icon and text (not colour alone), marks the box invalid, and never shows the key", () => {
    document.body.innerHTML = '<input id="k" value="sk-secret" /><div id="s" hidden></div>';
    const input = document.getElementById("k") as HTMLInputElement;
    const box = document.getElementById("s") as HTMLDivElement;
    const view = new DomKeyStatusView(input, box, t);
    view.render({ kind: "bad", problem: "invalid", status: 401 });
    expect(box.hidden).toBe(false);
    expect(box.querySelector("svg")).not.toBeNull();
    expect(box.textContent).toBe(t("keyInvalid"));
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.dataset["keyState"]).toBe("bad");
    expect(input.classList.contains("key-flash")).toBe(true);
    expect(box.textContent).not.toContain("sk-secret");
    view.render({ kind: "ok", models: 12 });
    expect(box.textContent).toContain("12");
    expect(input.hasAttribute("aria-invalid")).toBe(false);
    view.render({ kind: "idle" });
    expect(box.hidden).toBe(true);
    expect(input.dataset["keyState"]).toBeUndefined();
  });

  it("has a plain message for every problem", () => {
    for (const problem of ["invalid", "forbidden", "quota", "network", "server", "needsBaseUrl", "wrongProvider", "other"] as const) {
      const text = problemText(t, problem, 500, "gemini");
      expect(text.length, problem).toBeGreaterThan(10);
      expect(text, problem).not.toMatch(/\$\d|ARG/);
    }
    expect(problemText(t, "wrongProvider", undefined, "gemini")).toContain("Gemini");
    expect(problemText(t, "wrongProvider")).toBe(t("keyWrongShape"));
  });
});
