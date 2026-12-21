import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DefaultModelProvider, resolveSettings } from "../src/llm/defaultModel";
import { ModelCatalog } from "../src/llm/models/catalog";
import { anthropicThinking, AnthropicLister, GeminiLister, OpenAiCompatibleLister } from "../src/llm/models/listers";
import {
  formatPrice, normaliseModelId, OPENROUTER_MODELS_URL, OpenRouterPriceSource, parseOpenRouterModels, perMillion, pickDefaultModel,
  withPrices, type CatalogEntry,
} from "../src/llm/models/prices";
import type { ModelInfo } from "../src/llm/models/types";
import type { LlmProvider } from "../src/llm/provider";
import { GENERIC_THINKING_LEVELS, resolveThinking, thinkingLevels } from "../src/llm/thinking";
import type { KeyValueStore } from "../src/schema/cache";
import { parseBook, activeSettings } from "../src/settings/repository";
import type { Settings } from "../src/types";
import type { Fetcher } from "../src/util";

const openRouter = JSON.parse(readFileSync(join(__dirname, "fixtures", "llm", "openrouter-models.json"), "utf8")) as unknown;
const ids = (...list: string[]): ModelInfo[] => list.map((id) => ({ id, label: id }));
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });

class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, unknown>();
  async get(key: string) { return this.data.get(key); }
  async set(key: string, value: unknown) { this.data.set(key, value); }
  async remove(key: string) { this.data.delete(key); }
}

describe("live prices from OpenRouter's public model list", () => {
  it("reads per-token prices as USD per 1M, and keeps only priced text models", () => {
    const entries = parseOpenRouterModels(openRouter);
    expect(entries.map((e) => `${e.vendor}/${e.key}`)).toEqual([
      "google/gemini-helium", "google/gemini-2-5-flash", "google/gemini-2-5-flash-image", "anthropic/claude-sonnet-4-5", "openai/gpt-4o-mini",
    ]);
    expect(entries[0]).toEqual({ vendor: "google", key: "gemini-helium", input: 1.5, output: 7.5, reasons: true });
    expect(entries.find((e) => e.key === "gpt-4o-mini")?.reasons).toBe(false);
    expect(perMillion("-1")).toBeNull();
    expect(perMillion("0.00000015")).toBe(0.15);
  });

  it("matches the provider's own spelling of a model (dots, prefixes, dated snapshots)", () => {
    expect(normaliseModelId("claude-sonnet-4-5")).toBe(normaliseModelId("anthropic/claude-sonnet-4.5"));
    expect(normaliseModelId("models/gemini-2.5-flash")).toBe("gemini-2-5-flash");
    expect(normaliseModelId("gpt-4o-mini-2024-07-18")).toBe("gpt-4o-mini");
    const entries = parseOpenRouterModels(openRouter);
    const priced = withPrices("anthropic", ids("claude-sonnet-4-5", "claude-unknown"), entries);
    expect(priced[0]?.price).toEqual({ input: 3, output: 15, source: "catalog" });
    expect(priced[1]?.price).toBeUndefined();
    // Another provider's models never match (vendor must agree).
    expect(withPrices("openai", ids("gemini-helium"), entries)[0]?.price).toBeUndefined();
  });

  it("adds what the list knows about reasoning, but never overrides the provider's own answer", () => {
    const entries = parseOpenRouterModels(openRouter);
    expect(withPrices("gemini", ids("gemini-helium"), entries)[0]?.thinking).toEqual({ supported: true, levels: null });
    const own: ModelInfo = { id: "gemini-helium", label: "x", thinking: { supported: false, levels: null } };
    expect(withPrices("gemini", [own], entries)[0]?.thinking?.supported).toBe(false);
  });

  it("fetches once a day without any key or header, and keeps stale prices when offline", async () => {
    const seen: Array<{ url: string; init: RequestInit | undefined }> = [];
    let online = true;
    let now = 0;
    const fetcher: Fetcher = async (url, init) => {
      seen.push({ url, init });
      if (!online) throw new TypeError("Failed to fetch");
      return json(openRouter);
    };
    const source = new OpenRouterPriceSource(fetcher, new MemoryStore(), () => now, 1000);
    expect((await source.entries()).length).toBe(5);
    await source.entries();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe(OPENROUTER_MODELS_URL);
    expect(seen[0]?.init?.headers).toBeUndefined();
    now = 5000;
    online = false;
    expect((await source.entries()).length).toBe(5);
    expect(seen).toHaveLength(2);
  });

  it("returns no prices (not an error) when the list can't be reached and nothing is cached", async () => {
    const source = new OpenRouterPriceSource(async () => json({}, 503), new MemoryStore());
    expect(await source.entries()).toEqual([]);
  });
});

describe("default model = cheapest priced model", () => {
  it("picks the cheapest, weighing input three times output", () => {
    const models = withPrices("gemini", ids("gemini-helium", "gemini-2.5-flash", "gemini-new-unpriced"), parseOpenRouterModels(openRouter));
    expect(pickDefaultModel(models)).toMatchObject({ basis: "price", model: { id: "gemini-2.5-flash" } });
  });

  it("falls back to the provider's first listed model when nothing is priced", () => {
    expect(pickDefaultModel(ids("llama3", "mixtral"))).toMatchObject({ basis: "first", model: { id: "llama3" } });
    expect(pickDefaultModel([])).toBeNull();
  });

  it("uses an OpenAI-compatible router's own list prices", async () => {
    const lister = new OpenAiCompatibleLister(async () => json(openRouter), "https://openrouter.ai/api/v1", "k");
    const models = await lister.list();
    expect(models.find((m) => m.id === "openai/gpt-4o-mini")?.price).toEqual({ input: 0.15, output: 0.6, source: "provider" });
    expect(models.find((m) => m.id === "google/gemini-helium")?.thinking).toEqual({ supported: true, levels: null });
  });

  it("the catalog re-applies live prices on every read and never caches them with the list", async () => {
    const store = new MemoryStore();
    let entries: CatalogEntry[] = [{ vendor: "google", key: "gemini-helium", input: 1.5, output: 7.5, reasons: true }];
    const catalog = new ModelCatalog(() => ({ list: async () => ids("gemini-helium") }), store, Date.now, undefined, { entries: async () => entries });
    expect((await catalog.get({ provider: "gemini", apiKey: "k" })).models[0]?.price?.input).toBe(1.5);
    entries = [{ vendor: "google", key: "gemini-helium", input: 3, output: 15, reasons: true }];
    const cached = await catalog.get({ provider: "gemini", apiKey: "k" });
    expect(cached.source).toBe("cache");
    expect(cached.models[0]?.price?.input).toBe(3);
    expect(JSON.stringify([...store.data.values()])).not.toContain("catalog");
  });

  it("formats prices per 1M tokens", () => {
    expect(formatPrice({ input: 1.5, output: 7.5, source: "catalog" })).toBe("$1.50 / $7.50");
    expect(formatPrice({ input: 0.075, output: 0.3, source: "catalog" })).toBe("$0.075 / $0.30");
  });
});

describe("thinking levels come from the model list where it reports them", () => {
  it("reads Claude's effort levels from capabilities, in the API's order", () => {
    const caps = {
      thinking: { supported: true, types: { adaptive: { supported: true } } },
      effort: { supported: true, low: { supported: true }, medium: { supported: true }, high: { supported: true }, xhigh: { supported: false }, max: { supported: true } },
    };
    expect(anthropicThinking(caps)).toEqual({ supported: true, levels: ["low", "medium", "high", "max"] });
    expect(anthropicThinking({ thinking: { supported: false } })).toEqual({ supported: false, levels: null });
    expect(anthropicThinking(undefined)).toBeNull();
  });

  it("listers pass on what each provider says", async () => {
    const anthropic = await new AnthropicLister(async () => json({
      data: [{ id: "claude-x", display_name: "X", capabilities: { effort: { supported: true, low: { supported: true }, high: { supported: true } } } }],
      has_more: false,
    }), "k").list();
    expect(anthropic[0]?.thinking).toEqual({ supported: true, levels: ["low", "high"] });
    const gemini = await new GeminiLister(async () => json({
      models: [
        { name: "models/gemini-helium", supportedGenerationMethods: ["generateContent"], thinking: true },
        { name: "models/gemini-old", supportedGenerationMethods: ["generateContent"], thinking: false },
      ],
    }), "k").list();
    expect(gemini.find((m) => m.id === "gemini-helium")?.thinking).toEqual({ supported: true, levels: null });
    expect(gemini.find((m) => m.id === "gemini-old")?.thinking?.supported).toBe(false);
  });

  it("offers reported levels, else the usual ones, and none for a model that doesn't think", () => {
    expect(thinkingLevels({ supported: true, levels: ["low", "max"] })).toEqual(["low", "max"]);
    expect(thinkingLevels({ supported: true, levels: null })).toEqual(GENERIC_THINKING_LEVELS);
    expect(thinkingLevels(undefined)).toEqual(GENERIC_THINKING_LEVELS);
    expect(thinkingLevels({ supported: false, levels: null })).toEqual([]);
  });

  it("defaults to the lowest level; a saved choice wins; 'off' sends none", () => {
    expect(resolveThinking("", { supported: true, levels: ["minimal", "low"] })).toBe("minimal");
    expect(resolveThinking(undefined, undefined)).toBe("low");
    expect(resolveThinking("high", { supported: true, levels: ["low", "high"] })).toBe("high");
    expect(resolveThinking("off", undefined)).toBeUndefined();
    expect(resolveThinking("", { supported: false, levels: null })).toBeUndefined();
  });
});

describe("resolving 'Default' at run time", () => {
  const base: Settings = { provider: "gemini", apiKey: "k", model: "" };
  const list = async () => ({
    models: withPrices("gemini", [
      { id: "gemini-helium", label: "H", thinking: { supported: true, levels: null } },
      { id: "gemini-2.5-flash", label: "F", thinking: { supported: true, levels: ["low", "high"] } },
    ], parseOpenRouterModels(openRouter)),
    source: "live" as const,
  });

  it("fills in the cheapest model and its lowest level", async () => {
    expect(await resolveSettings(base, list)).toMatchObject({ model: "gemini-2.5-flash", thinking: "low" });
  });

  it("keeps the user's choices and looks nothing up when both are set", async () => {
    let lookups = 0;
    const resolved = await resolveSettings({ ...base, model: "gemini-helium", thinking: "high" }, async () => { lookups++; return list(); });
    expect(resolved).toMatchObject({ model: "gemini-helium", thinking: "high" });
    expect(lookups).toBe(0);
  });

  it("says what to do when no model is chosen and no list loads", async () => {
    await expect(resolveSettings(base, async () => ({ models: [], source: "unavailable" as const }))).rejects.toThrow(/Choose one in Settings/);
  });

  it("DefaultModelProvider resolves once, and again after a failed lookup", async () => {
    let calls = 0;
    const made: Settings[] = [];
    const inner: LlmProvider = { id: "gemini", complete: async () => "{}" };
    const provider = new DefaultModelProvider(base, async () => {
      calls++;
      if (calls === 1) throw new Error("offline");
      return list();
    }, (s) => { made.push(s); return inner; });
    await expect(provider.complete({ system: "", user: "", json: true })).rejects.toThrow("offline");
    await provider.complete({ system: "", user: "", json: true });
    await provider.complete({ system: "", user: "", json: true });
    expect(calls).toBe(2);
    expect(made).toEqual([{ ...base, model: "gemini-2.5-flash", thinking: "low" }]);
  });

  it("saved settings keep the thinking choice per provider", () => {
    const book = parseBook({ format: 2, provider: "gemini", providers: { gemini: { apiKey: "k", model: "m", thinking: "high" }, openai: { apiKey: "o", model: "" } } });
    expect(activeSettings(book)).toEqual({ provider: "gemini", apiKey: "k", model: "m", thinking: "high" });
  });
});

