import { describe, expect, it } from "vitest";
import { DefaultModelProvider, resolveModel } from "../src/llm/defaultModel";
import { FALLBACK_MODELS, ModelCatalog } from "../src/llm/models/catalog";
import { OpenAiCompatibleLister } from "../src/llm/models/listers";
import {
  formatPrice, isDefaultCandidate, pickDefaultModel, PRICES_CHECKED, tablePrice, withPrices,
} from "../src/llm/models/pricing";
import type { ModelInfo } from "../src/llm/models/types";
import type { LlmProvider } from "../src/llm/provider";
import type { KeyValueStore } from "../src/schema/cache";
import type { ProviderId, Settings } from "../src/types";
import type { Fetcher } from "../src/util";

const ids = (...list: string[]): ModelInfo[] => list.map((id) => ({ id, label: id }));

class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, unknown>();
  async get(key: string) { return this.data.get(key); }
  async set(key: string, value: unknown) { this.data.set(key, value); }
  async remove(key: string) { this.data.delete(key); }
}

describe("default model = cheapest suitable model", () => {
  it("picks the cheapest priced Gemini text model and skips embeddings, previews and retired models", () => {
    const listed = ids(
      "gemini-helium", "gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.1-flash-lite",
      "gemini-embedding-001", "gemini-2.0-flash-lite", "gemini-3-flash-preview", "gemini-2.5-flash-preview-tts", "imagen-4.0-generate-001",
    );
    const pick = pickDefaultModel("gemini", listed);
    expect(pick).toMatchObject({ basis: "price", model: { id: "gemini-3.1-flash-lite", price: { input: 0.25, output: 1.5, source: "table" } } });
  });

  it("weighs input three times output, as a typical rating call does", () => {
    // claude-haiku-5-5 (0.10/0.50) beats everything; without it sonnet-5-5 (2/10) beats opus-5-5 (4/20).
    expect(pickDefaultModel("anthropic", ids("claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"))?.model.id).toBe("claude-haiku-5-5");
    expect(pickDefaultModel("anthropic", ids("claude-opus-5-5", "claude-sonnet-5-5"))?.model.id).toBe("claude-sonnet-5-5");
  });

  it("matches dated snapshots to their base price", () => {
    expect(tablePrice("openai", "gpt-4o-mini-2024-07-18")).toMatchObject({ input: 0.15, output: 0.6 });
    expect(tablePrice("gemini", "models/gemini-helium")).toMatchObject({ input: 1.5 });
  });

  it("never lets an unpriced model beat a priced one; guesses by name only when nothing is priced", () => {
    expect(pickDefaultModel("gemini", ids("gemini-mystery-nano", "gemini-helium"))?.model.id).toBe("gemini-helium");
    expect(pickDefaultModel("custom", ids("llama3-70b", "qwen-small", "mixtral"))).toMatchObject({ basis: "name", model: { id: "qwen-small" } });
    expect(pickDefaultModel("custom", ids("llama3", "mixtral"))).toMatchObject({ basis: "first", model: { id: "llama3" } });
    expect(pickDefaultModel("custom", ids("nomic-embed-text"))).toBeNull();
  });

  it("uses prices an OpenAI-compatible router lists (OpenRouter), skipping free variants", async () => {
    const fetcher: Fetcher = async () => new Response(JSON.stringify({
      data: [
        { id: "vendor/big", name: "Big", pricing: { prompt: "0.000003", completion: "0.000015" } },
        { id: "vendor/small", name: "Small", pricing: { prompt: "0.0000001", completion: "0.0000004" } },
        { id: "vendor/small:free", name: "Small (free)", pricing: { prompt: "0", completion: "0" } },
        { id: "vendor/auto", name: "Auto", pricing: { prompt: "-1", completion: "-1" } },
      ],
    }));
    const models = await new OpenAiCompatibleLister(fetcher, "https://openrouter.ai/api/v1", "k").list();
    expect(models.find((m) => m.id === "vendor/big")?.price).toEqual({ input: 3, output: 15, source: "provider" });
    expect(models.find((m) => m.id === "vendor/auto")?.price).toBeUndefined();
    expect(pickDefaultModel("custom", models)?.model.id).toBe("vendor/small");
  });

  it("every fallback list yields a default, so 'Default' works offline too", () => {
    for (const provider of ["anthropic", "openai", "gemini", "deepseek"] as ProviderId[]) {
      const pick = pickDefaultModel(provider, ids(...FALLBACK_MODELS[provider]));
      expect(pick?.basis, provider).toBe("price");
    }
    expect(PRICES_CHECKED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("formats prices per 1M tokens", () => {
    expect(formatPrice({ input: 1.5, output: 7.5, source: "table" })).toBe("$1.50 / $7.50");
    expect(formatPrice({ input: 0.075, output: 0.3, source: "table" })).toBe("$0.075 / $0.30");
    expect(isDefaultCandidate("text-embedding-3-small")).toBe(false);
  });

  it("the catalog adds table prices and keeps provider prices in its cache", async () => {
    const store = new MemoryStore();
    const catalog = new ModelCatalog(() => ({ list: async () => ids("gemini-helium", "gemini-x") }), store);
    const live = await catalog.get({ provider: "gemini", apiKey: "k" });
    expect(live.models.find((m) => m.id === "gemini-helium")?.price?.source).toBe("table");
    const cached = await catalog.get({ provider: "gemini", apiKey: "k" });
    expect(cached.source).toBe("cache");
    expect(cached.models.find((m) => m.id === "gemini-helium")?.price?.input).toBe(1.5);
    expect(withPrices("gemini", ids("gemini-x"))[0]?.price).toBeUndefined();
  });
});

describe("DefaultModelProvider", () => {
  const settings: Settings = { provider: "gemini", apiKey: "k", model: "" };

  it("resolves 'Default' to the cheapest listed model on first use, once", async () => {
    let lookups = 0;
    const made: string[] = [];
    const provider = new DefaultModelProvider(
      settings,
      async () => { lookups++; return { models: ids("gemini-helium", "gemini-3.8-flash"), source: "live" as const }; },
      (s) => { made.push(s.model); return { id: "gemini", complete: async () => `{"model":"${s.model}"}` }; },
    );
    expect(await provider.complete({ system: "", user: "", json: true })).toBe('{"model":"gemini-3.8-flash"}');
    await provider.complete({ system: "", user: "", json: true });
    expect(lookups).toBe(1);
    expect(made).toEqual(["gemini-3.8-flash"]);
  });

  it("keeps the user's own choice without looking anything up", async () => {
    let lookups = 0;
    const model = await resolveModel({ ...settings, model: "gemini-helium" }, async () => { lookups++; return { models: [], source: "live" }; });
    expect(model).toBe("gemini-helium");
    expect(lookups).toBe(0);
  });

  it("tries the lookup again after it failed", async () => {
    let calls = 0;
    const inner: LlmProvider = { id: "gemini", complete: async () => "{}" };
    const provider = new DefaultModelProvider(settings, async () => {
      calls++;
      if (calls === 1) throw new Error("offline");
      return { models: ids("gemini-helium"), source: "live" };
    }, () => inner);
    await expect(provider.complete({ system: "", user: "", json: true })).rejects.toThrow("offline");
    expect(await provider.complete({ system: "", user: "", json: true })).toBe("{}");
  });
});
