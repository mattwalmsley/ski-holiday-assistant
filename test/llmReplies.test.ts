import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { anthropicThinksByDefault, geminiThinking, isOpenAiReasoningModel, THINKING_HEADROOM } from "../src/llm/adapters";
import { createProvider } from "../src/llm/factory";
import { completeJson, repairNote } from "../src/llm/json";
import { testModel } from "../src/llm/modelTest";
import { LlmError, LlmReplyError, type LlmProvider, type LlmRequest, type ReplyInfo } from "../src/llm/provider";
import { UsageMeter } from "../src/llm/usage";
import type { StorageAreaLike } from "../src/settings/repository";
import { HolidayAnalyser } from "../src/analysis/analyser";
import { englishTranslator } from "../src/i18n/english";
import type { Listing, ProviderId } from "../src/types";
import { extractJson, JsonReplyError, type Fetcher } from "../src/util";
import { ScriptedLlm } from "./helpers";

/** Provider replies captured in the shapes the APIs document, one file per failure mode. */
const fixture = (name: string): unknown => JSON.parse(readFileSync(join(__dirname, "fixtures", "llm", `${name}.json`), "utf8")) as unknown;

interface Sent { url: string; body: Record<string, unknown> }

/** Answers each request with the next body in the queue (status 200 unless given as [status, body]). */
function queueFetch(...replies: Array<unknown | [number, unknown]>): { fetcher: Fetcher; sent: Sent[] } {
  const sent: Sent[] = [];
  const fetcher: Fetcher = async (url, init) => {
    sent.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    const next = replies.shift();
    const [status, body] = Array.isArray(next) && typeof next[0] === "number" ? (next as [number, unknown]) : [200, next];
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };
  return { fetcher, sent };
}

const noWait = { maxAttempts: 1, baseDelayMs: 1, sleep: async () => undefined };
const req: LlmRequest = { system: "sys", user: "usr", json: true, maxTokens: 3000 };

function llm(provider: ProviderId, model: string, fetcher: Fetcher, seen: ReplyInfo[] = []): LlmProvider {
  return createProvider({ provider, apiKey: "k", model }, fetcher, noWait, { reply: (info) => seen.push(info) });
}

async function failure(promise: Promise<unknown>): Promise<LlmReplyError> {
  const err = await promise.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(LlmReplyError);
  return err as LlmReplyError;
}

describe("Gemini replies (the 'No JSON object found' bug)", () => {
  it("gives thinking models a low thinking level and headroom, since thinking counts against maxOutputTokens", async () => {
    const { fetcher, sent } = queueFetch(fixture("gemini-fenced"));
    await llm("gemini", "gemini-helium", fetcher).complete(req);
    const config = sent[0]?.body["generationConfig"] as Record<string, unknown>;
    expect(config).toMatchObject({ responseMimeType: "application/json", thinkingConfig: { thinkingLevel: "low" } });
    expect(config["maxOutputTokens"]).toBe(3000 + THINKING_HEADROOM);
  });

  it("chooses thinking settings per model family", () => {
    expect(geminiThinking("gemini-4-hydrogen")).toEqual({ thinkingLevel: "low" });
    expect(geminiThinking("gemini-3.8-flash")).toEqual({ thinkingLevel: "low" });
    expect(geminiThinking("gemini-2.5-flash")).toEqual({ thinkingBudget: 0 });
    expect(geminiThinking("gemini-2.5-pro")).toEqual({ thinkingBudget: 128 });
    expect(geminiThinking("gemini-2.5-flash-lite")).toBeNull();
    expect(geminiThinking("gemini-2.0-flash")).toBeNull();
    expect(geminiThinking("gemma-3-27b-it")).toBeNull();
  });

  it("adds no headroom when thinking is switched off", async () => {
    const { fetcher, sent } = queueFetch(fixture("gemini-fenced"));
    await llm("gemini", "gemini-2.5-flash", fetcher).complete(req);
    expect((sent[0]?.body["generationConfig"] as Record<string, unknown>)["maxOutputTokens"]).toBe(3000);
  });

  it("reports a cut-off reply as truncated, with the finish reason and the thinking tokens it spent", async () => {
    const seen: ReplyInfo[] = [];
    const err = await failure(llm("gemini", "gemini-helium", queueFetch(fixture("gemini-max-tokens-thinking")).fetcher, seen).complete(req));
    expect(err.kind).toBe("truncated");
    expect(err.finishReason).toBe("MAX_TOKENS");
    expect(err.message).toContain("gemini (gemini-helium)");
    expect(err.message).toContain("2960 tokens went on hidden thinking");
    expect(err.partialText).toContain("Val Thorens");
    expect(seen[0]).toMatchObject({ finishReason: "MAX_TOKENS", usage: { inputTokens: 2140, outputTokens: 3000, thinkingTokens: 2960 } });
  });

  it("reports MAX_TOKENS with no text at all as truncated, not as a bad response shape", async () => {
    const err = await failure(llm("gemini", "gemini-helium", queueFetch(fixture("gemini-max-tokens-no-text")).fetcher).complete(req));
    expect(err.kind).toBe("truncated");
  });

  it("accepts a MAX_TOKENS reply whose JSON is nevertheless complete", async () => {
    const reply = { candidates: [{ content: { parts: [{ text: '{"a":1}' }] }, finishReason: "MAX_TOKENS" }] };
    expect(await llm("gemini", "gemini-helium", queueFetch(reply).fetcher).complete(req)).toBe('{"a":1}');
  });

  it("skips thought parts and joins an answer split across parts; reports cached tokens", async () => {
    const seen: ReplyInfo[] = [];
    const text = await llm("gemini", "gemini-helium", queueFetch(fixture("gemini-thought-parts")).fetcher, seen).complete(req);
    expect(text).toBe('{"summary": "ok", "verdicts": []}');
    expect(seen[0]?.usage).toMatchObject({ inputTokens: 5200, cachedInputTokens: 4096, outputTokens: 312, thinkingTokens: 300 });
  });

  it("reports safety stops and blocked prompts as blocked", async () => {
    const safety = await failure(llm("gemini", "gemini-helium", queueFetch(fixture("gemini-safety")).fetcher).complete(req));
    expect(safety.kind).toBe("blocked");
    expect(safety.message).toContain("SAFETY");
    const prompt = await failure(llm("gemini", "gemini-helium", queueFetch(fixture("gemini-prompt-blocked")).fetcher).complete(req));
    expect(prompt.kind).toBe("blocked");
    expect(prompt.message).toContain("PROHIBITED_CONTENT");
  });

  it("reports an empty answer as empty", async () => {
    const err = await failure(llm("gemini", "gemini-helium", queueFetch(fixture("gemini-empty-stop")).fetcher).complete(req));
    expect(err.kind).toBe("empty");
    expect(err.message).toContain("STOP");
  });

  it("drops thinkingConfig once if the model refuses it, and doesn't send it again", async () => {
    const refused = [400, { error: { code: 400, message: "Thinking level is not supported for this model." } }];
    const { fetcher, sent } = queueFetch(refused, fixture("gemini-fenced"), fixture("gemini-fenced"));
    const model = llm("gemini", "gemini-test-no-thinking", fetcher);
    await model.complete(req);
    await model.complete(req);
    expect(sent).toHaveLength(3);
    expect((sent[0]?.body["generationConfig"] as Record<string, unknown>)["thinkingConfig"]).toBeDefined();
    expect((sent[1]?.body["generationConfig"] as Record<string, unknown>)["thinkingConfig"]).toBeUndefined();
    expect((sent[2]?.body["generationConfig"] as Record<string, unknown>)["thinkingConfig"]).toBeUndefined();
  });

  it("does not retry other 400s", async () => {
    const { fetcher, sent } = queueFetch([400, { error: { message: "API key not valid" } }]);
    await expect(llm("gemini", "gemini-helium", fetcher).complete(req)).rejects.toMatchObject({ status: 400 });
    expect(sent).toHaveLength(1);
  });
});

describe("Anthropic replies", () => {
  it("reads the text after a thinking block, asks for low effort and caches the system prompt", async () => {
    const seen: ReplyInfo[] = [];
    const { fetcher, sent } = queueFetch(fixture("anthropic-thinking-then-text"));
    expect(await llm("anthropic", "claude-sonnet-5-5", fetcher, seen).complete(req)).toBe('{"summary": "ok", "verdicts": []}');
    expect(sent[0]?.body).toMatchObject({
      max_tokens: 3000 + THINKING_HEADROOM,
      output_config: { effort: "low" },
      system: [{ type: "text", text: "sys", cache_control: { type: "ephemeral" } }],
    });
    // input_tokens excludes cache reads; the total is reported as input.
    expect(seen[0]?.usage).toMatchObject({ inputTokens: 2100, cachedInputTokens: 1800, outputTokens: 420 });
  });

  it("leaves effort out for models that don't think by default", async () => {
    expect(anthropicThinksByDefault("claude-haiku-5-5")).toBe(true);
    expect(anthropicThinksByDefault("claude-opus-4-6")).toBe(true);
    expect(anthropicThinksByDefault("claude-haiku-4-5")).toBe(false);
    const { fetcher, sent } = queueFetch(fixture("anthropic-thinking-then-text"));
    await llm("anthropic", "claude-haiku-4-5", fetcher).complete(req);
    expect(sent[0]?.body["output_config"]).toBeUndefined();
    expect(sent[0]?.body["max_tokens"]).toBe(3000);
  });

  it("reports max_tokens as truncated and refusals as blocked", async () => {
    expect((await failure(llm("anthropic", "claude-sonnet-5-5", queueFetch(fixture("anthropic-max-tokens")).fetcher).complete(req))).kind).toBe("truncated");
    const refusal = await failure(llm("anthropic", "claude-sonnet-5-5", queueFetch(fixture("anthropic-refusal")).fetcher).complete(req));
    expect(refusal.kind).toBe("blocked");
    expect(refusal.message).toContain("refusal");
  });

  it("drops output_config if the model refuses effort", async () => {
    const { fetcher, sent } = queueFetch(
      [400, { type: "error", error: { type: "invalid_request_error", message: "output_config.effort: not supported on this model" } }],
      fixture("anthropic-thinking-then-text"),
    );
    await llm("anthropic", "claude-sonnet-5-9-test", fetcher).complete(req);
    expect(sent[1]?.body["output_config"]).toBeUndefined();
  });
});

describe("OpenAI-compatible replies", () => {
  it("uses max_completion_tokens with headroom and low reasoning effort for reasoning models", async () => {
    expect(isOpenAiReasoningModel("gpt-6-luna")).toBe(true);
    expect(isOpenAiReasoningModel("o4-mini")).toBe(true);
    expect(isOpenAiReasoningModel("gpt-4o-mini")).toBe(false);
    const ok = { choices: [{ message: { content: "{}" }, finish_reason: "stop" }] };
    const { fetcher, sent } = queueFetch(ok, ok);
    await llm("openai", "gpt-5.4-mini", fetcher).complete(req);
    expect(sent[0]?.body).toMatchObject({ max_completion_tokens: 3000 + THINKING_HEADROOM, reasoning_effort: "low" });
    await llm("openai", "gpt-4o-mini", fetcher).complete(req);
    expect(sent[1]?.body).toMatchObject({ max_completion_tokens: 3000 });
    expect(sent[1]?.body["reasoning_effort"]).toBeUndefined();
    expect(sent[1]?.body["max_tokens"]).toBeUndefined();
  });

  it("keeps max_tokens for custom servers", async () => {
    const { fetcher, sent } = queueFetch({ choices: [{ message: { content: "{}" }, finish_reason: "stop" }] });
    await createProvider({ provider: "custom", apiKey: "", model: "llama3", baseUrl: "http://localhost:11434/v1" }, fetcher, noWait).complete(req);
    expect(sent[0]?.body["max_tokens"]).toBe(3000);
    expect(sent[0]?.body["max_completion_tokens"]).toBeUndefined();
  });

  it("maps finish reasons and refusals to specific errors and reports cached and reasoning tokens", async () => {
    const seen: ReplyInfo[] = [];
    const length = await failure(llm("openai", "gpt-6-luna", queueFetch(fixture("openai-length")).fetcher, seen).complete(req));
    expect(length.kind).toBe("truncated");
    expect(length.message).toContain("11000 tokens went on hidden thinking");
    expect(seen[0]?.usage).toEqual({ inputTokens: 2100, cachedInputTokens: 1792, outputTokens: 11192, thinkingTokens: 11000 });
    expect((await failure(llm("openai", "gpt-6-luna", queueFetch(fixture("openai-refusal")).fetcher).complete(req))).kind).toBe("blocked");
    expect((await failure(llm("openai", "gpt-6-luna", queueFetch(fixture("openai-content-filter")).fetcher).complete(req))).kind).toBe("blocked");
    expect((await failure(llm("openai", "gpt-6-luna", queueFetch(fixture("openai-null-content")).fetcher).complete(req))).kind).toBe("empty");
  });

  it("DeepSeek reports its prompt cache hits too", async () => {
    const seen: ReplyInfo[] = [];
    const reply = { choices: [{ message: { content: "{}" }, finish_reason: "stop" }], usage: { prompt_tokens: 100, prompt_cache_hit_tokens: 64, completion_tokens: 5 } };
    await llm("deepseek", "deepseek-flash", queueFetch(reply).fetcher, seen).complete(req);
    expect(seen[0]?.usage).toMatchObject({ cachedInputTokens: 64 });
  });

  it("refuses to build a provider without a model (the default is resolved before this)", () => {
    expect(() => createProvider({ provider: "gemini", apiKey: "k", model: "" }, queueFetch().fetcher)).toThrow(LlmError);
  });
});

describe("extractJson problems", () => {
  it("names what was wrong", () => {
    const problem = (text: string): string => {
      try {
        extractJson(text);
        return "parsed";
      } catch (err) {
        return err instanceof JsonReplyError ? err.problem : "other";
      }
    };
    expect(problem("")).toBe("empty");
    expect(problem("Sorry, I can't rate these.")).toBe("no-json");
    expect(problem('{"summary": "cut')).toBe("unfinished");
    expect(problem('{"summary": "a", "verdicts": [{"index": 0}')).toBe("unfinished");
    expect(problem('{"a": 1,}')).toBe("invalid");
    expect(() => extractJson("Sorry")).toThrow(/it began: "Sorry"/);
  });
});

describe("completeJson: one repair retry", () => {
  it("retries a cut-off reply once with a repair note at the end and twice the budget", async () => {
    const llmScript = new ScriptedLlm(['{"summary": "cut', '{"ok": true}']);
    expect(await completeJson(llmScript, req)).toEqual({ ok: true });
    expect(llmScript.requests[1]?.user.startsWith("usr")).toBe(true); // the start stays the same (cache-friendly)
    expect(llmScript.requests[1]?.user).toContain("could not be used");
    expect(llmScript.requests[1]?.maxTokens).toBe(6000);
    expect(llmScript.requests[1]?.system).toBe("sys");
  });

  it("keeps the budget for a reply that simply wasn't JSON, and says when the retry failed too", async () => {
    const llmScript = new ScriptedLlm(["Sure! Here are my thoughts.", "Still prose."]);
    await expect(completeJson(llmScript, req)).rejects.toThrow(/No JSON object found.*also after one retry/);
    expect(llmScript.requests[1]?.maxTokens).toBe(3000);
  });

  it("retries an adapter's truncated error, but never a refusal", async () => {
    let calls = 0;
    const truncatedOnce: LlmProvider = {
      id: "t",
      complete: async () => {
        calls++;
        if (calls === 1) throw new LlmReplyError("cut", "truncated", "MAX_TOKENS", "");
        return "{}";
      },
    };
    expect(await completeJson(truncatedOnce, req)).toEqual({});
    let refusals = 0;
    const refusing: LlmProvider = { id: "r", complete: async () => { refusals++; throw new LlmReplyError("no", "blocked", "SAFETY", ""); } };
    await expect(completeJson(refusing, req)).rejects.toMatchObject({ kind: "blocked" });
    expect(refusals).toBe(1);
  });

  it("repair note is short and asks for JSON only", () => {
    expect(repairNote("cut off")).toContain("only the complete JSON object");
  });
});

describe("HolidayAnalyser with a thinking Gemini model (regression)", () => {
  const listing: Listing = {
    name: "Hotel Alpina", location: "Val Thorens", price: 900, currency: "GBP", priceText: "£900", dates: "Sat 13 Mar", board: null, extras: {},
  };
  const climate = { lookup: () => Promise.resolve(null) };
  const good = { candidates: [{ content: { parts: [{ text: JSON.stringify({ summary: "s", verdicts: [{ index: 0, snowScore: 7, confidence: "medium", reasoning: "r", valueNotes: "v", redFlags: [] }] }) }] }, finishReason: "STOP" }] };

  it("recovers from a reply cut off by thinking with one retry", async () => {
    const { fetcher, sent } = queueFetch(fixture("gemini-max-tokens-thinking"), good);
    const report = await new HolidayAnalyser(llm("gemini", "gemini-helium", fetcher), climate).analyse([listing], 3);
    expect(report.verdicts).toHaveLength(1);
    expect(sent).toHaveLength(2);
  });

  it("explains the failure when the retry is cut off too, instead of 'No JSON object found'", async () => {
    const { fetcher } = queueFetch(fixture("gemini-max-tokens-thinking"), fixture("gemini-max-tokens-no-text"));
    const err = await new HolidayAnalyser(llm("gemini", "gemini-helium", fetcher), climate, () => undefined, englishTranslator())
      .analyse([listing], 3).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    const message = (err as Error).message;
    expect(message).toMatch(/ran out of output tokens.*MAX_TOKENS.*also after one retry/);
    expect(message).not.toContain("No JSON object found");
  });

  it("sends the same system prompt for every batch, with the stable instructions in it", async () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ ...listing, name: `Hotel ${i}` }));
    const script = new ScriptedLlm([JSON.stringify({ summary: "a", verdicts: [] }), JSON.stringify({ summary: "b", verdicts: [] })]);
    await new HolidayAnalyser(script, climate).analyse(many, 3);
    expect(script.requests).toHaveLength(2);
    expect(script.requests[0]?.system).toBe(script.requests[1]?.system);
    expect(script.requests[0]?.system).toContain("Return JSON:");
    expect(script.requests[0]?.user).not.toContain("Return JSON:");
    expect(script.requests[0]?.user.startsWith("Travel month: 3")).toBe(true);
  });
});

describe("Test model", () => {
  it("reports success and latency", async () => {
    let t = 1000;
    const result = await testModel(new ScriptedLlm(['{"ok": true}']), () => (t += 450));
    expect(result).toEqual({ ok: true, latencyMs: 450 });
  });

  it("reports the provider's error", async () => {
    const { fetcher } = queueFetch([404, { error: { message: "models/gemini-nope is not found" } }]);
    const result = await testModel(llm("gemini", "gemini-nope", fetcher));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatchObject({ status: 404 });
  });

  it("sends a tiny JSON request", async () => {
    const { fetcher, sent } = queueFetch(fixture("gemini-fenced"));
    await testModel(llm("gemini", "gemini-helium", fetcher));
    expect(JSON.stringify(sent[0]?.body).length).toBeLessThan(600);
  });
});

describe("usage meter", () => {
  it("adds up the token counts providers report", async () => {
    const data: Record<string, unknown> = {};
    const area: StorageAreaLike = {
      get: async (key: string) => ({ [key]: data[key] }),
      set: async (items: Record<string, unknown>) => { Object.assign(data, items); },
      remove: async (key: string) => { delete data[key]; },
    } as StorageAreaLike;
    const meter = new UsageMeter(area);
    await meter.record(400, 40);
    await meter.recordReported({ inputTokens: 5200, cachedInputTokens: 4096, outputTokens: 312 });
    const snap = await meter.snapshot();
    expect(snap.calls).toBe(1);
    expect(snap.reported).toEqual({ calls: 1, inputTokens: 5200, cachedInputTokens: 4096, outputTokens: 312 });
  });
});
