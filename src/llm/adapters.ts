import { asNumber, asRecord, asString, extractJson, type Fetcher } from "../util";
import {
  LlmError, LlmReplyError, type LlmObserver, type LlmProvider, type LlmRequest, type ReplyInfo, type TokenUsage,
} from "./provider";

export interface AdapterConfig {
  readonly apiKey: string;
  readonly model: string;
  readonly baseUrl?: string;
}

export interface RetryPolicy {
  readonly maxAttempts: number;
  readonly baseDelayMs: number;
  readonly sleep: (ms: number) => Promise<void>;
  /** Random spread added to each wait, as a fraction (0.25 = up to +25%), so retries don't land together. Default none. */
  readonly jitter?: number;
  readonly random?: () => number;
  /** No single wait exceeds this (also caps Retry-After). Default 30 s. */
  readonly maxDelayMs?: number;
}

const DEFAULT_RETRY: RetryPolicy = {
  maxAttempts: 4,
  baseDelayMs: 3000, // 3 s, 6 s, 12 s: busy models (503 "high demand") usually clear within a few seconds
  jitter: 0.25,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** Overloaded / rate-limited / flaky upstreams are worth retrying; auth and bad requests are not. */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "the provider";
  }
}

const TRANSIENT_STATUSES: ReadonlySet<number> = new Set([429, 500, 502, 503, 504]);

/** Seconds or an HTTP date, as milliseconds; null when absent or unusable. */
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | null {
  if (value === null) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

/**
 * Extra output tokens allowed for models whose hidden thinking counts against the same limit.
 * Thinking is billed only as used; the limit just stops a runaway reply. Without this headroom a
 * thinking model can spend the whole budget reasoning and return an empty or cut-off answer.
 */
export const THINKING_HEADROOM = 8192;

/** A request field the model may not accept; dropped (and remembered) when the provider says so. */
interface OptionalField {
  readonly path: readonly string[];
  /** Matches the provider's 400 message when it is this field that was refused. */
  readonly refusedWhen: RegExp;
}

/** model + field pairs a provider refused in this worker's lifetime, so they aren't sent again. */
const refusedFields = new Set<string>();

function withoutPath(body: Record<string, unknown>, path: readonly string[]): Record<string, unknown> {
  const [head, ...rest] = path;
  if (head === undefined || !(head in body)) return body;
  const copy = { ...body };
  if (rest.length === 0) {
    delete copy[head];
    return copy;
  }
  const inner = asRecord(copy[head]);
  if (inner) copy[head] = withoutPath(inner, rest);
  return copy;
}

const nonNegative = (value: unknown): number | undefined => {
  const n = asNumber(value);
  return n !== null && n >= 0 ? n : undefined;
};

function compactUsage(usage: TokenUsage): TokenUsage | null {
  const entries = Object.entries(usage).filter(([, v]) => v !== undefined);
  return entries.length > 0 ? (Object.fromEntries(entries) as TokenUsage) : null;
}

abstract class HttpAdapter implements LlmProvider {
  abstract readonly id: string;

  constructor(
    protected readonly config: AdapterConfig,
    protected readonly fetcher: Fetcher,
    protected readonly retry: RetryPolicy = DEFAULT_RETRY,
    protected readonly observer?: LlmObserver,
  ) {}

  abstract complete(request: LlmRequest): Promise<string>;

  /**
   * Posts `body`, leaving out optional fields this model refused before. If the provider refuses
   * one now (400 naming it), it is dropped and the request is sent once more without it.
   */
  protected async postAdaptive(
    url: string, headers: Record<string, string>, body: Record<string, unknown>, optional: readonly OptionalField[],
  ): Promise<unknown> {
    const key = (f: OptionalField): string => `${this.id}:${this.config.model}:${f.path.join(".")}`;
    let sent = body;
    for (const f of optional) if (refusedFields.has(key(f))) sent = withoutPath(sent, f.path);
    try {
      return await this.postJson(url, headers, sent);
    } catch (err) {
      if (!(err instanceof LlmError) || err.status !== 400) throw err;
      const refused = optional.filter((f) => !refusedFields.has(key(f)) && f.refusedWhen.test(err.message));
      if (refused.length === 0) throw err;
      for (const f of refused) {
        refusedFields.add(key(f));
        sent = withoutPath(sent, f.path);
      }
      return this.postJson(url, headers, sent);
    }
  }

  protected async postJson(url: string, headers: Record<string, string>, body: unknown): Promise<unknown> {
    const init: RequestInit = {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    };
    for (let attempt = 1; ; attempt++) {
      let response: Response;
      try {
        response = await this.fetcher(url, init);
      } catch (err) {
        // fetch() rejects (TypeError "Failed to fetch") when no response arrived at all: dropped
        // connection, DNS/VPN hiccup, blocker, or the worker being cut off. Usually transient.
        if (attempt < this.retry.maxAttempts) {
          await this.retry.sleep(this.delay(attempt, null));
          continue;
        }
        const reason = err instanceof Error ? err.message : String(err);
        throw new LlmError(
          `${this.id}: couldn't reach ${hostOf(url)} after ${attempt} attempts (${reason}). Check your connection, VPN, and any ad/privacy blocker, then try again.`,
          undefined,
          "network",
        );
      }
      if (response.ok) return (await response.json()) as unknown;

      const detail = (await response.text()).slice(0, 300);
      const retryable = TRANSIENT_STATUSES.has(response.status) && attempt < this.retry.maxAttempts;
      if (!retryable) {
        const tries = attempt > 1 ? ` after ${attempt} attempts` : "";
        throw new LlmError(`${this.id} request failed (${response.status})${tries}: ${detail}`, response.status);
      }
      await this.retry.sleep(this.delay(attempt, parseRetryAfter(response.headers.get("retry-after"))));
    }
  }

  /** Exponential backoff with jitter; a provider's Retry-After wins if it asks for longer. Never above the cap. */
  private delay(attempt: number, retryAfterMs: number | null): number {
    const { baseDelayMs, jitter = 0, random = Math.random, maxDelayMs = 30_000 } = this.retry;
    const backoff = baseDelayMs * 2 ** (attempt - 1) * (1 + jitter * random());
    return Math.round(Math.min(maxDelayMs, Math.max(backoff, retryAfterMs ?? 0)));
  }

  /**
   * Reports the reply, then returns its text or throws a specific error. A reply cut off at the
   * token limit is still accepted when its JSON happens to be complete.
   */
  protected settle(
    text: string, stop: "ok" | "truncated" | "blocked", finishReason: string | null, usage: TokenUsage | null, startedAt: number,
  ): string {
    const info: ReplyInfo = {
      provider: this.id, model: this.config.model, finishReason, usage, text, latencyMs: Date.now() - startedAt,
    };
    try {
      this.observer?.reply(info);
    } catch {
      // A listener must never break the call.
    }
    const who = `${this.id} (${this.config.model})`;
    const why = finishReason ? `finish reason ${finishReason}` : "no finish reason given";
    if (stop === "blocked") {
      throw new LlmReplyError(`${who} refused or blocked the reply (${why}).`, "blocked", finishReason, text);
    }
    if (stop === "truncated" && !completeJson(text)) {
      const thinking = usage?.thinkingTokens;
      const spent = thinking ? `; ${thinking} tokens went on hidden thinking` : "";
      throw new LlmReplyError(
        `${who} hit its output-token limit before finishing the reply (${why}${spent}).`,
        "truncated", finishReason, text,
      );
    }
    if (text.trim() === "") {
      throw new LlmReplyError(`${who} returned an empty reply (${why}).`, "empty", finishReason, text);
    }
    return text;
  }
}

function completeJson(text: string): boolean {
  try {
    extractJson(text);
    return true;
  } catch {
    return false;
  }
}

/** OpenAI reasoning models: hidden reasoning shares max_completion_tokens; effort can be lowered. */
export const isOpenAiReasoningModel = (model: string): boolean => /^(o\d|gpt-[5-9])/i.test(model);

/** OpenAI, and anything OpenAI-compatible (Ollama, OpenRouter, LM Studio...) via baseUrl. */
export class OpenAiAdapter extends HttpAdapter {
  readonly id: string = "openai";

  /** Provider-specific request fields (subclasses override). */
  protected extraBody(): Record<string, unknown> {
    return {};
  }

  protected defaultBaseUrl(): string {
    return "https://api.openai.com/v1";
  }

  /** OpenAI itself only: max_tokens is deprecated there and refused by reasoning models. */
  protected isOpenAi(): boolean {
    return this.id === "openai" && this.config.baseUrl === undefined;
  }

  async complete(request: LlmRequest): Promise<string> {
    const base = (this.config.baseUrl ?? this.defaultBaseUrl()).replace(/\/+$/, "");
    const reasoning = this.isOpenAi() && isOpenAiReasoningModel(this.config.model);
    const body: Record<string, unknown> = {
      model: this.config.model,
      messages: [
        { role: "system", content: request.system },
        { role: "user", content: request.user },
      ],
      ...this.extraBody(),
    };
    if (request.json) body["response_format"] = { type: "json_object" };
    if (request.maxTokens) {
      if (this.isOpenAi()) body["max_completion_tokens"] = request.maxTokens + (reasoning ? THINKING_HEADROOM : 0);
      else body["max_tokens"] = request.maxTokens;
    }
    if (reasoning) body["reasoning_effort"] = "low";

    const startedAt = Date.now();
    const data = asRecord(
      await this.postAdaptive(`${base}/chat/completions`, { authorization: `Bearer ${this.config.apiKey}` }, body, [
        { path: ["reasoning_effort"], refusedWhen: /reasoning/i },
      ]),
    );
    const choices = data?.["choices"];
    const first = Array.isArray(choices) ? asRecord(choices[0] as unknown) : null;
    const message = asRecord(first?.["message"]);
    const finishReason = asString(first?.["finish_reason"]);
    const usage = openAiUsage(data?.["usage"]);
    const refusal = asString(message?.["refusal"]);
    const text = asString(message?.["content"]) ?? "";
    const stop = refusal || finishReason === "content_filter" ? "blocked" : finishReason === "length" ? "truncated" : "ok";
    return this.settle(text, stop, refusal ? `refusal: ${refusal.slice(0, 120)}` : finishReason, usage, startedAt);
  }
}

function openAiUsage(raw: unknown): TokenUsage | null {
  const u = asRecord(raw);
  if (!u) return null;
  const prompt = asRecord(u["prompt_tokens_details"]);
  const completion = asRecord(u["completion_tokens_details"]);
  return compactUsage({
    inputTokens: nonNegative(u["prompt_tokens"]),
    // OpenAI reports prompt_tokens_details.cached_tokens; DeepSeek reports prompt_cache_hit_tokens.
    cachedInputTokens: nonNegative(prompt?.["cached_tokens"]) ?? nonNegative(u["prompt_cache_hit_tokens"]),
    outputTokens: nonNegative(u["completion_tokens"]),
    thinkingTokens: nonNegative(completion?.["reasoning_tokens"]),
  });
}

/**
 * DeepSeek: OpenAI-compatible, but thinking mode is on by default (slow, and it spends the
 * token budget), and JSON mode can return blank content when output isn't valid JSON.
 */
export class DeepSeekAdapter extends OpenAiAdapter {
  override readonly id: string = "deepseek";
  private static readonly MAX_BLANK_RETRIES = 2;

  protected override extraBody(): Record<string, unknown> {
    return { thinking: { type: "disabled" } };
  }

  protected override defaultBaseUrl(): string {
    return "https://api.deepseek.com";
  }

  override async complete(request: LlmRequest): Promise<string> {
    for (let attempt = 0; attempt < DeepSeekAdapter.MAX_BLANK_RETRIES; attempt++) {
      try {
        return await super.complete(request);
      } catch (err) {
        if (!(err instanceof LlmReplyError) || err.kind !== "empty") throw err;
      }
    }
    try {
      return await super.complete(request);
    } catch (err) {
      if (err instanceof LlmReplyError && err.kind === "empty") {
        throw new LlmReplyError(
          "deepseek returned blank content repeatedly (its JSON mode blanks output it can't parse as JSON)",
          "empty", err.finishReason, "",
        );
      }
      throw err;
    }
  }
}

/**
 * Thinking settings for a Gemini model, or null to send none. Gemini 3 and later (including names
 * without a number, such as gemini-helium) take a thinking level; 2.5 takes a token budget; older
 * models don't think. "low" is accepted by every Gemini 3+/4 model; "minimal" is not.
 */
export function geminiThinking(model: string): Record<string, unknown> | null {
  const id = model.toLowerCase().replace(/^models\//, "");
  if (!id.startsWith("gemini-")) return null; // gemma, learnlm...
  if (/^gemini-(1\.|2\.0)/.test(id)) return null;
  if (/^gemini-2\.5-flash-lite/.test(id)) return null; // doesn't think unless asked to
  if (/^gemini-2\.5-pro/.test(id)) return { thinkingBudget: 128 }; // can't be switched off; 128 is its minimum
  if (/^gemini-2\.5/.test(id)) return { thinkingBudget: 0 };
  return { thinkingLevel: "low" };
}

const GEMINI_BLOCKED = new Set(["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY", "LANGUAGE"]);

export class GeminiAdapter extends HttpAdapter {
  readonly id = "gemini";

  async complete(request: LlmRequest): Promise<string> {
    const base = (this.config.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
    const thinking = geminiThinking(this.config.model);
    // Gemini counts thinking tokens against maxOutputTokens: without headroom a thinking model
    // can spend the whole limit reasoning and stop with MAX_TOKENS and little or no answer.
    const thinks = thinking !== null && !("thinkingBudget" in thinking && thinking["thinkingBudget"] === 0);
    const generationConfig: Record<string, unknown> = {
      ...(request.json ? { responseMimeType: "application/json" } : {}),
      ...(request.maxTokens ? { maxOutputTokens: request.maxTokens + (thinks ? THINKING_HEADROOM : 0) } : {}),
      ...(thinking ? { thinkingConfig: thinking } : {}),
    };
    const body = {
      systemInstruction: { parts: [{ text: request.system }] },
      contents: [{ role: "user", parts: [{ text: request.user }] }],
      generationConfig,
    };
    const startedAt = Date.now();
    const data = asRecord(
      await this.postAdaptive(
        `${base}/models/${encodeURIComponent(this.config.model)}:generateContent`,
        { "x-goog-api-key": this.config.apiKey },
        body,
        [{ path: ["generationConfig", "thinkingConfig"], refusedWhen: /thinking/i }],
      ),
    );
    const usage = geminiUsage(data?.["usageMetadata"]);
    const candidates = data?.["candidates"];
    const first = Array.isArray(candidates) ? asRecord(candidates[0] as unknown) : null;
    if (!first) {
      const blockReason = asString(asRecord(data?.["promptFeedback"])?.["blockReason"]);
      return this.settle("", blockReason ? "blocked" : "ok", blockReason ? `prompt ${blockReason}` : null, usage, startedAt);
    }
    const finishReason = asString(first["finishReason"]);
    const parts = asRecord(first["content"])?.["parts"];
    // Thought summaries (thought: true) are not the answer; the answer may span several parts.
    const text = (Array.isArray(parts) ? (parts as unknown[]) : [])
      .map((p) => asRecord(p))
      .filter((p): p is Record<string, unknown> => p !== null && p["thought"] !== true)
      .map((p) => asString(p["text"]) ?? "")
      .join("");
    const stop = finishReason === "MAX_TOKENS" ? "truncated" : finishReason && GEMINI_BLOCKED.has(finishReason) ? "blocked" : "ok";
    return this.settle(text, stop, finishReason, usage, startedAt);
  }
}

function geminiUsage(raw: unknown): TokenUsage | null {
  const u = asRecord(raw);
  if (!u) return null;
  const answer = nonNegative(u["candidatesTokenCount"]);
  const thoughts = nonNegative(u["thoughtsTokenCount"]);
  return compactUsage({
    inputTokens: nonNegative(u["promptTokenCount"]),
    cachedInputTokens: nonNegative(u["cachedContentTokenCount"]),
    // Gemini counts thoughts separately; both are billed as output.
    outputTokens: answer === undefined && thoughts === undefined ? undefined : (answer ?? 0) + (thoughts ?? 0),
    thinkingTokens: thoughts,
  });
}

/**
 * Claude models that think by default (4.6 and later, all 5-series): their thinking shares
 * max_tokens, and `output_config.effort` is the only way to keep it short.
 */
export const anthropicThinksByDefault = (model: string): boolean =>
  /^claude-(?:fable|mythos|opus|sonnet|haiku)-(?:[5-9]|4-[6-9])(?:\b|-|$)/i.test(model);

export class AnthropicAdapter extends HttpAdapter {
  readonly id = "anthropic";

  async complete(request: LlmRequest): Promise<string> {
    const base = (this.config.baseUrl ?? "https://api.anthropic.com/v1").replace(/\/+$/, "");
    const thinks = anthropicThinksByDefault(this.config.model);
    const body: Record<string, unknown> = {
      model: this.config.model,
      max_tokens: (request.maxTokens ?? 4096) + (thinks ? THINKING_HEADROOM : 0),
      // The system prompt holds the stable instructions; marking it lets repeated calls within
      // five minutes read it from the prompt cache (silently ignored when it is too short to cache).
      system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: request.user }],
      ...(thinks ? { output_config: { effort: "low" } } : {}),
    };
    const startedAt = Date.now();
    const data = asRecord(
      await this.postAdaptive(
        `${base}/messages`,
        {
          "x-api-key": this.config.apiKey,
          "anthropic-version": "2023-06-01",
          // Required for calls made directly from a browser context.
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body,
        [{ path: ["output_config"], refusedWhen: /effort|output_config/i }],
      ),
    );
    const content = data?.["content"];
    // Thinking blocks come first on thinking models; the answer is in the text blocks.
    const text = (Array.isArray(content) ? (content as unknown[]) : [])
      .map((b) => asRecord(b))
      .filter((b): b is Record<string, unknown> => b !== null && b["type"] === "text")
      .map((b) => asString(b["text"]) ?? "")
      .join("");
    const stopReason = asString(data?.["stop_reason"]);
    const stop = stopReason === "refusal" ? "blocked" : stopReason === "max_tokens" ? "truncated" : "ok";
    return this.settle(text, stop, stopReason, anthropicUsage(data?.["usage"]), startedAt);
  }
}

function anthropicUsage(raw: unknown): TokenUsage | null {
  const u = asRecord(raw);
  if (!u) return null;
  const uncached = nonNegative(u["input_tokens"]);
  const read = nonNegative(u["cache_read_input_tokens"]);
  const written = nonNegative(u["cache_creation_input_tokens"]);
  return compactUsage({
    // Anthropic's input_tokens excludes cache reads and writes; add them so it means "all input", as elsewhere.
    inputTokens: uncached === undefined ? undefined : uncached + (read ?? 0) + (written ?? 0),
    cachedInputTokens: read,
    cacheWriteTokens: written,
    outputTokens: nonNegative(u["output_tokens"]),
  });
}
