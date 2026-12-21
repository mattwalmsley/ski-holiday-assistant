import { describe, expect, it } from "vitest";
import { createProvider } from "../src/llm/factory";
import { LlmError } from "../src/llm/provider";
import { extractJson, inferMonth, mapLimit, type Fetcher } from "../src/util";

interface Captured { url: string; init: RequestInit }

function fakeFetch(body: unknown, status = 200): { fetcher: Fetcher; calls: Captured[] } {
  const calls: Captured[] = [];
  const fetcher: Fetcher = async (url, init) => {
    calls.push({ url, init: init ?? {} });
    return new Response(JSON.stringify(body), { status });
  };
  return { fetcher, calls };
}

const req = { system: "sys", user: "usr", json: true } as const;

describe("LLM adapters", () => {
  it("OpenAI: correct URL/auth/body and parses reply", async () => {
    const { fetcher, calls } = fakeFetch({ choices: [{ message: { content: "hi" } }] });
    const llm = createProvider({ provider: "openai", apiKey: "k", model: "gpt-4o-mini" }, fetcher);
    expect(await llm.complete(req)).toBe("hi");
    expect(calls[0]?.url).toBe("https://api.openai.com/v1/chat/completions");
    expect((calls[0]?.init.headers as Record<string, string>)["authorization"]).toBe("Bearer k");
    expect(JSON.parse(String(calls[0]?.init.body))).toMatchObject({ model: "gpt-4o-mini", response_format: { type: "json_object" } });
  });

  it("Custom: uses baseUrl", async () => {
    const { fetcher, calls } = fakeFetch({ choices: [{ message: { content: "ok" } }] });
    const llm = createProvider({ provider: "custom", apiKey: "k", model: "llama3", baseUrl: "http://localhost:11434/v1/" }, fetcher);
    await llm.complete(req);
    expect(calls[0]?.url).toBe("http://localhost:11434/v1/chat/completions");
  });

  it("Gemini: header key, system instruction, JSON mime type", async () => {
    const { fetcher, calls } = fakeFetch({ candidates: [{ content: { parts: [{ text: "g" }] } }] });
    const llm = createProvider({ provider: "gemini", apiKey: "gk", model: "gemini-x" }, fetcher);
    expect(await llm.complete(req)).toBe("g");
    expect(calls[0]?.url).toContain("/models/gemini-x:generateContent");
    expect((calls[0]?.init.headers as Record<string, string>)["x-goog-api-key"]).toBe("gk");
    expect(JSON.parse(String(calls[0]?.init.body)).generationConfig.responseMimeType).toBe("application/json");
  });

  it("Anthropic: browser-access header and message shape", async () => {
    const { fetcher, calls } = fakeFetch({ content: [{ type: "text", text: "c" }] });
    const llm = createProvider({ provider: "anthropic", apiKey: "ak", model: "claude-sonnet-5-5" }, fetcher);
    expect(await llm.complete(req)).toBe("c");
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers["anthropic-dangerous-direct-browser-access"]).toBe("true");
    expect(headers["x-api-key"]).toBe("ak");
    expect(JSON.parse(String(calls[0]?.init.body))).toMatchObject({
      model: "claude-sonnet-5-5",
      system: [{ type: "text", text: "sys", cache_control: { type: "ephemeral" } }],
    });
  });

  it("surfaces HTTP errors and bad shapes as LlmError", async () => {
    const bad = createProvider({ provider: "openai", apiKey: "k", model: "m" }, fakeFetch({ error: "nope" }, 401).fetcher);
    await expect(bad.complete(req)).rejects.toMatchObject({ name: "LlmError", status: 401 });
    const odd = createProvider({ provider: "anthropic", apiKey: "k", model: "m" }, fakeFetch({ weird: true }).fetcher);
    await expect(odd.complete(req)).rejects.toBeInstanceOf(LlmError);
  });
});

describe("DeepSeek adapter", () => {
  const noWait = { maxAttempts: 2, baseDelayMs: 1, sleep: async () => undefined };

  it("uses the DeepSeek endpoint, JSON mode and disables thinking", async () => {
    const { fetcher, calls } = fakeFetch({ choices: [{ message: { content: "{}" } }] });
    const llm = createProvider({ provider: "deepseek", apiKey: "dk", model: "deepseek-flash" }, fetcher, noWait);
    expect(await llm.complete(req)).toBe("{}");
    expect(calls[0]?.url).toBe("https://api.deepseek.com/chat/completions");
    expect((calls[0]?.init.headers as Record<string, string>)["authorization"]).toBe("Bearer dk");
    expect(JSON.parse(String(calls[0]?.init.body))).toMatchObject({
      model: "deepseek-flash",
      thinking: { type: "disabled" },
      response_format: { type: "json_object" },
    });
  });

  it("retries blank content (DeepSeek JSON-mode quirk) then succeeds", async () => {
    let n = 0;
    const fetcher: Fetcher = async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: n++ === 0 ? "   " : '{"a":1}' } }] }));
    const llm = createProvider({ provider: "deepseek", apiKey: "k", model: "m" }, fetcher, noWait);
    expect(await llm.complete(req)).toBe('{"a":1}');
    expect(n).toBe(2);
  });

  it("fails clearly if content stays blank", async () => {
    const fetcher: Fetcher = async () => new Response(JSON.stringify({ choices: [{ message: { content: "" } }] }));
    const llm = createProvider({ provider: "deepseek", apiKey: "k", model: "m" }, fetcher, noWait);
    await expect(llm.complete(req)).rejects.toThrow(/blank content/);
  });

  it("does not leak the thinking flag into plain OpenAI requests", async () => {
    const { fetcher, calls } = fakeFetch({ choices: [{ message: { content: "x" } }] });
    await createProvider({ provider: "openai", apiKey: "k", model: "m" }, fetcher).complete(req);
    expect(JSON.parse(String(calls[0]?.init.body))).not.toHaveProperty("thinking");
  });
});

describe("retries", () => {
  const delays: number[] = [];
  const retry = { maxAttempts: 4, baseDelayMs: 100, sleep: async (ms: number) => void delays.push(ms) };

  function sequence(statuses: number[]): { fetcher: Fetcher; count: () => number } {
    let i = 0;
    const fetcher: Fetcher = async () => {
      const status = statuses[Math.min(i++, statuses.length - 1)] ?? 200;
      return status === 200
        ? new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "ok" }] } }] }))
        : new Response(JSON.stringify({ error: { message: "busy" } }), { status });
    };
    return { fetcher, count: () => i };
  }

  it("retries 503s with exponential backoff, then succeeds", async () => {
    delays.length = 0;
    const { fetcher, count } = sequence([503, 503, 200]);
    const llm = createProvider({ provider: "gemini", apiKey: "k", model: "m" }, fetcher, retry);
    expect(await llm.complete(req)).toBe("ok");
    expect(count()).toBe(3);
    expect(delays).toEqual([100, 200]);
  });

  it("gives up after maxAttempts and says how many tries it made", async () => {
    const { fetcher, count } = sequence([503]);
    const llm = createProvider({ provider: "gemini", apiKey: "k", model: "m" }, fetcher, retry);
    await expect(llm.complete(req)).rejects.toThrow(/503\) after 4 attempts/);
    expect(count()).toBe(4);
  });

  it("retries network-level failures ('Failed to fetch') and then succeeds", async () => {
    delays.length = 0;
    let calls = 0;
    const fetcher: Fetcher = async () => {
      calls++;
      if (calls <= 2) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "ok" }] } }] }));
    };
    const llm = createProvider({ provider: "gemini", apiKey: "k", model: "m" }, fetcher, retry);
    expect(await llm.complete(req)).toBe("ok");
    expect(calls).toBe(3);
    expect(delays).toEqual([100, 200]);
  });

  it("explains a persistent network failure: which host, how many tries, what to check", async () => {
    const fetcher: Fetcher = async () => { throw new TypeError("Failed to fetch"); };
    const llm = createProvider({ provider: "gemini", apiKey: "secret-key", model: "m" }, fetcher, retry);
    const error = (await llm.complete(req).catch((e: unknown) => e)) as Error;
    expect(error.message).toMatch(/couldn't reach generativelanguage\.googleapis\.com after 4 attempts/);
    expect(error.message).toMatch(/ad\/privacy blocker/);
    expect(error.message).not.toContain("secret-key");
  });

  it("does not retry auth errors", async () => {
    const { fetcher, count } = sequence([401]);
    const llm = createProvider({ provider: "gemini", apiKey: "k", model: "m" }, fetcher, retry);
    await expect(llm.complete(req)).rejects.toMatchObject({ status: 401 });
    expect(count()).toBe(1);
  });
});

describe("util", () => {
  it("mapLimit never runs more than the limit at once and keeps order", async () => {
    let active = 0;
    let peak = 0;
    const out = await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      peak = Math.max(peak, ++active);
      await new Promise((r) => setTimeout(r, 2));
      active--;
      return n * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14]);
    expect(peak).toBe(3);
  });

  it("extractJson handles fences and chatter", () => {
    expect(extractJson('Here:\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('blah {"a":{"b":2}} trailing')).toEqual({ a: { b: 2 } });
    expect(() => extractJson("no json")).toThrow();
  });
  it("inferMonth", () => {
    expect(inferMonth("Sat 13 Mar | 8 days")).toBe(3);
    expect(inferMonth("December 2026")).toBe(12);
    expect(inferMonth("8 days")).toBeNull();
  });
});
