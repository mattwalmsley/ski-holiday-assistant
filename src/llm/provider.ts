export interface LlmRequest {
  readonly system: string;
  readonly user: string;
  /** Ask the provider for JSON output where it supports a native mode. */
  readonly json: boolean;
  /**
   * Tokens the visible answer may need. Adapters add headroom for models whose hidden thinking
   * counts against the same limit (Gemini 2.5+, Claude 4.6+, OpenAI reasoning models).
   */
  readonly maxTokens?: number;
}

/** The only thing the rest of the app knows about an LLM. */
export interface LlmProvider {
  readonly id: string;
  complete(request: LlmRequest): Promise<string>;
}

/**
 * Why a call failed, in terms the UI can explain without showing the provider's raw JSON.
 * truncated: the reply hit the output-token limit; blocked: a safety filter or refusal stopped it;
 * empty: the provider answered with no text at all.
 */
export type LlmFailureKind = "busy" | "auth" | "network" | "truncated" | "blocked" | "empty" | "other";

export function kindForStatus(status: number | undefined): LlmFailureKind {
  if (status === 429 || status === 503 || status === 529) return "busy";
  if (status === 401 || status === 403) return "auth";
  return "other";
}

export class LlmError extends Error {
  readonly kind: LlmFailureKind;
  constructor(message: string, readonly status?: number, kind?: LlmFailureKind) {
    super(message);
    this.name = "LlmError";
    this.kind = kind ?? kindForStatus(status);
  }
}

/** Token counts as the provider reported them (absent fields were not reported). */
export interface TokenUsage {
  readonly inputTokens?: number;
  /** Input tokens served from the provider's prompt cache (cheaper). */
  readonly cachedInputTokens?: number;
  /** Anthropic only: input tokens written to the cache on this call (slightly dearer). */
  readonly cacheWriteTokens?: number;
  /** Billed output tokens, hidden thinking included. */
  readonly outputTokens?: number;
  /** The part of outputTokens that was hidden thinking. */
  readonly thinkingTokens?: number;
}

/** What an adapter saw for one call: enough to debug a bad reply without the request or the key. */
export interface ReplyInfo {
  readonly provider: string;
  readonly model: string;
  /** The provider's own stop reason (Gemini finishReason, OpenAI finish_reason, Anthropic stop_reason). */
  readonly finishReason: string | null;
  readonly usage: TokenUsage | null;
  /** The answer text (thinking excluded). The debug sink clips and redacts it. */
  readonly text: string;
  readonly latencyMs: number;
}

/** Optional listener for every reply (debug report, usage meter). Must not throw. */
export interface LlmObserver {
  reply(info: ReplyInfo): void;
}

/**
 * The provider answered, but not with something usable. Carries the stop reason and the partial
 * text so the debug report shows what came back.
 */
export class LlmReplyError extends LlmError {
  constructor(
    message: string,
    kind: "truncated" | "blocked" | "empty",
    readonly finishReason: string | null,
    readonly partialText: string,
  ) {
    super(message, undefined, kind);
    this.name = "LlmReplyError";
  }
}
