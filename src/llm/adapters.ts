import { asRecord, asString, type Fetcher } from "../util";
import { LlmError, type LlmProvider, type LlmRequest } from "./provider";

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

abstract class HttpAdapter implements LlmProvider {
  abstract readonly id: string;

  constructor(
    protected readonly config: AdapterConfig,
    protected readonly fetcher: Fetcher,
    protected readonly retry: RetryPolicy = DEFAULT_RETRY,
  ) {}

  abstract complete(request: LlmRequest): Promise<string>;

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

  protected requireText(value: string | null, where: string): string {
    if (value === null) throw new LlmError(`${this.id}: unexpected response shape (${where})`);
    return value;
  }
}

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

  async complete(request: LlmRequest): Promise<string> {
    const base = (this.config.baseUrl ?? this.defaultBaseUrl()).replace(/\/+$/, "");
    const body: Record<string, unknown> = {
      model: this.config.model,
      messages: [
        { role: "system", content: request.system },
        { role: "user", content: request.user },
      ],
      ...this.extraBody(),
    };
    if (request.json) body["response_format"] = { type: "json_object" };
    if (request.maxTokens) body["max_tokens"] = request.maxTokens;

    const data = asRecord(
      await this.postJson(`${base}/chat/completions`, { authorization: `Bearer ${this.config.apiKey}` }, body),
    );
    const choices = data?.["choices"];
    const first = Array.isArray(choices) ? asRecord(choices[0] as unknown) : null;
    const message = asRecord(first?.["message"]);
    return this.requireText(asString(message?.["content"]), "choices[0].message.content");
  }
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
    for (let attempt = 0; attempt <= DeepSeekAdapter.MAX_BLANK_RETRIES; attempt++) {
      const text = await super.complete(request);
      if (text.trim() !== "") return text;
    }
    throw new LlmError("deepseek returned blank content repeatedly (its JSON mode blanks output it can't parse as JSON)");
  }
}

export class GeminiAdapter extends HttpAdapter {
  readonly id = "gemini";

  async complete(request: LlmRequest): Promise<string> {
    const base = (this.config.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
    const body = {
      systemInstruction: { parts: [{ text: request.system }] },
      contents: [{ role: "user", parts: [{ text: request.user }] }],
      generationConfig: {
        ...(request.json ? { responseMimeType: "application/json" } : {}),
        ...(request.maxTokens ? { maxOutputTokens: request.maxTokens } : {}),
      },
    };
    const data = asRecord(
      await this.postJson(
        `${base}/models/${encodeURIComponent(this.config.model)}:generateContent`,
        { "x-goog-api-key": this.config.apiKey },
        body,
      ),
    );
    const candidates = data?.["candidates"];
    const first = Array.isArray(candidates) ? asRecord(candidates[0] as unknown) : null;
    const content = asRecord(first?.["content"]);
    const parts = content?.["parts"];
    const part = Array.isArray(parts) ? asRecord(parts[0] as unknown) : null;
    return this.requireText(asString(part?.["text"]), "candidates[0].content.parts[0].text");
  }
}

export class AnthropicAdapter extends HttpAdapter {
  readonly id = "anthropic";

  async complete(request: LlmRequest): Promise<string> {
    const base = (this.config.baseUrl ?? "https://api.anthropic.com/v1").replace(/\/+$/, "");
    const body = {
      model: this.config.model,
      max_tokens: request.maxTokens ?? 4096,
      system: request.system,
      messages: [{ role: "user", content: request.user }],
    };
    const data = asRecord(
      await this.postJson(
        `${base}/messages`,
        {
          "x-api-key": this.config.apiKey,
          "anthropic-version": "2023-06-01",
          // Required for calls made directly from a browser context.
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body,
      ),
    );
    const content = data?.["content"];
    const first = Array.isArray(content) ? asRecord(content[0] as unknown) : null;
    return this.requireText(asString(first?.["text"]), "content[0].text");
  }
}
