import { describe, expect, it } from "vitest";
import { FALLBACK_MODELS, ModelCatalog } from "../src/llm/models/catalog";
import {
  AnthropicLister, GeminiLister, OpenAiCompatibleLister, createModelLister, isOpenAiChatModel,
} from "../src/llm/models/listers";
import { ModelListError, type ModelLister } from "../src/llm/models/types";
import type { KeyValueStore } from "../src/schema/cache";
import type { Fetcher } from "../src/util";

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });

class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, unknown>();
  async get(key: string) { return this.data.get(key); }
  async set(key: string, value: unknown) { this.data.set(key, value); }
  async remove(key: string) { this.data.delete(key); }
}

describe("listers", () => {
  it("OpenAI: keeps chat models only, sorted, with bearer auth", async () => {
    const seen: Array<{ url: string; headers: HeadersInit | undefined }> = [];
    const fetcher: Fetcher = async (url, init) => {
      seen.push({ url, headers: init?.headers });
      return json({ data: [{ id: "text-embedding-3-small" }, { id: "gpt-4o" }, { id: "whisper-1" }, { id: "o3-mini" }, { id: "gpt-4o-audio-preview" }] });
    };
    const models = await createModelLister({ provider: "openai", apiKey: "k" }, fetcher).list();
    expect(models.map((m) => m.id)).toEqual(["gpt-4o", "o3-mini"]);
    expect(seen[0]?.url).toBe("https://api.openai.com/v1/models");
    expect(seen[0]?.headers).toMatchObject({ authorization: "Bearer k" });
    expect(isOpenAiChatModel("dall-e-3")).toBe(false);
  });

  it("custom OpenAI-compatible servers need a base URL and keep every model", async () => {
    expect(() => createModelLister({ provider: "custom", apiKey: "" }, async () => json({}))).toThrow(ModelListError);
    const fetcher: Fetcher = async (url) => {
      expect(url).toBe("http://localhost:11434/v1/models");
      return json({ data: [{ id: "llama3" }, { id: "nomic-embed" }] });
    };
    const lister = new OpenAiCompatibleLister(fetcher, "http://localhost:11434/v1/", "");
    expect((await lister.list()).map((m) => m.id)).toEqual(["llama3", "nomic-embed"]);
  });

  it("Anthropic: follows pages and uses display names", async () => {
    const urls: string[] = [];
    const fetcher: Fetcher = async (url) => {
      urls.push(url);
      return url.includes("after_id=b")
        ? json({ data: [{ id: "c", display_name: "C" }], has_more: false, last_id: "c" })
        : json({ data: [{ id: "a", display_name: "A" }, { id: "b", display_name: "B" }], has_more: true, last_id: "b" });
    };
    const models = await new AnthropicLister(fetcher, "k").list();
    expect(models).toEqual([{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }]);
    expect(urls[1]).toContain("after_id=b");
  });

  it("Gemini: only generateContent models, 'models/' prefix stripped, pages followed", async () => {
    const fetcher: Fetcher = async (url) =>
      url.includes("pageToken=t2")
        ? json({ models: [{ name: "models/gemini-b", displayName: "B", supportedGenerationMethods: ["generateContent"] }] })
        : json({
            models: [
              { name: "models/embedding-001", supportedGenerationMethods: ["embedContent"] },
              { name: "models/gemini-a", displayName: "A", supportedGenerationMethods: ["generateContent"] },
            ],
            nextPageToken: "t2",
          });
    const models = await new GeminiLister(fetcher, "k").list();
    expect(models.map((m) => m.id)).toEqual(["gemini-b", "gemini-a"]);
  });

  it("explains an auth failure", async () => {
    const lister = new OpenAiCompatibleLister(async () => json({}, 401), "https://x.test", "bad");
    await expect(lister.list()).rejects.toThrow(/check the API key/);
  });
});

describe("ModelCatalog", () => {
  const live: ModelLister = { list: async () => [{ id: "m1", label: "M1" }] };
  const config = { provider: "anthropic", apiKey: "k" } as const;

  it("lists live, then serves the cache until it expires or a refresh is forced", async () => {
    let now = 1_000;
    let calls = 0;
    const catalog = new ModelCatalog(() => ({ list: async () => { calls++; return live.list(); } }), new MemoryStore(), () => now, 10_000);
    expect((await catalog.get(config)).source).toBe("live");
    expect((await catalog.get(config)).source).toBe("cache");
    now += 20_000;
    expect((await catalog.get(config)).source).toBe("live");
    expect((await catalog.get(config, true)).source).toBe("live");
    expect(calls).toBe(3);
  });

  it("falls back to the curated list with the reason, and never caches a failure", async () => {
    const store = new MemoryStore();
    const failing = new ModelCatalog(() => ({ list: async () => { throw new ModelListError("Could not load models (401) (check the API key)"); } }), store);
    const result = await failing.get(config);
    expect(result.source).toBe("fallback");
    expect(result.models.map((m) => m.id)).toEqual([...FALLBACK_MODELS.anthropic]);
    expect(result.problem).toContain("401");
    expect(store.data.size).toBe(0);
  });

  it("does not call the provider without an API key, and never stores the key", async () => {
    const store = new MemoryStore();
    let called = false;
    const catalog = new ModelCatalog(() => ({ list: async () => { called = true; return live.list(); } }), store);
    expect((await catalog.get({ provider: "openai", apiKey: "" })).source).toBe("fallback");
    expect(called).toBe(false);
    await catalog.get({ provider: "openai", apiKey: "sk-secret" });
    expect(JSON.stringify([...store.data.entries()])).not.toContain("sk-secret");
  });
});
