import type { StorageAreaLike } from "../settings/repository";
import type { LlmProvider, LlmRequest, TokenUsage } from "./provider";

/** AI usage in this browser session: what the panel's meter shows and what the cap is checked against. */
export interface UsageSnapshot {
  readonly calls: number;
  readonly limit: number;
  /** Rough token estimate (characters / 4): good enough to see cost growing, not a bill. */
  readonly inputTokens: number;
  readonly outputTokens: number;
  /**
   * Token counts the providers reported (calls that returned usage only). cachedInputTokens is the
   * part of the input billed at the cheaper cached rate.
   */
  readonly reported: { readonly calls: number; readonly inputTokens: number; readonly cachedInputTokens: number; readonly outputTokens: number };
}

/** Default cap on AI requests per browser session, manual and automatic together. */
export const DEFAULT_CALL_LIMIT = 60;
const KEY = "llmUsage";
const CHARS_PER_TOKEN = 4;

interface Counts {
  calls: number;
  inputChars: number;
  outputChars: number;
  reportedCalls: number;
  reportedInput: number;
  reportedCached: number;
  reportedOutput: number;
}

const ZERO: Counts = { calls: 0, inputChars: 0, outputChars: 0, reportedCalls: 0, reportedInput: 0, reportedCached: 0, reportedOutput: 0 };

export class UsageLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageLimitError";
  }
}

/** Counts AI requests in session storage (cleared when the browser closes; survives the worker being unloaded). */
export class UsageMeter {
  private queue: Promise<void> = Promise.resolve();
  constructor(private readonly area: StorageAreaLike, readonly limit: number = DEFAULT_CALL_LIMIT) {}

  async snapshot(): Promise<UsageSnapshot> {
    const c = await this.load();
    return {
      calls: c.calls,
      limit: this.limit,
      inputTokens: Math.round(c.inputChars / CHARS_PER_TOKEN),
      outputTokens: Math.round(c.outputChars / CHARS_PER_TOKEN),
      reported: { calls: c.reportedCalls, inputTokens: c.reportedInput, cachedInputTokens: c.reportedCached, outputTokens: c.reportedOutput },
    };
  }

  async remaining(): Promise<number> {
    return Math.max(0, this.limit - (await this.load()).calls);
  }

  /** Read-modify-write, serialised so parallel batches can't lose a count. */
  record(inputChars: number, outputChars: number): Promise<void> {
    return this.update((c) => ({ ...c, calls: c.calls + 1, inputChars: c.inputChars + inputChars, outputChars: c.outputChars + outputChars }));
  }

  /** Adds the token counts a provider reported for one reply (does not count a call: record() does). */
  recordReported(usage: TokenUsage): Promise<void> {
    return this.update((c) => ({
      ...c,
      reportedCalls: c.reportedCalls + 1,
      reportedInput: c.reportedInput + (usage.inputTokens ?? 0),
      reportedCached: c.reportedCached + (usage.cachedInputTokens ?? 0),
      reportedOutput: c.reportedOutput + (usage.outputTokens ?? 0),
    }));
  }

  private update(change: (c: Counts) => Counts): Promise<void> {
    this.queue = this.queue.then(async () => {
      await this.area.set({ [KEY]: change(await this.load()) });
    }).catch(() => undefined);
    return this.queue;
  }

  async reset(): Promise<void> {
    await this.area.remove(KEY);
  }

  private async load(): Promise<Counts> {
    const raw = (await this.area.get(KEY))[KEY];
    if (typeof raw !== "object" || raw === null) return { ...ZERO };
    const r = raw as Record<string, unknown>;
    const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
    return {
      calls: num(r["calls"]), inputChars: num(r["inputChars"]), outputChars: num(r["outputChars"]),
      reportedCalls: num(r["reportedCalls"]), reportedInput: num(r["reportedInput"]),
      reportedCached: num(r["reportedCached"]), reportedOutput: num(r["reportedOutput"]),
    };
  }
}

/**
 * Wraps a provider so every request is counted and none is sent once the session cap is reached.
 * Failed requests count too: they can still cost money, and a failing loop must not run forever.
 */
export class MeteredLlm implements LlmProvider {
  readonly id: string;
  constructor(
    private readonly inner: LlmProvider,
    private readonly meter: UsageMeter,
    private readonly limitMessage: (limit: number) => string,
  ) {
    this.id = inner.id;
  }

  async complete(request: LlmRequest): Promise<string> {
    if ((await this.meter.remaining()) <= 0) throw new UsageLimitError(this.limitMessage(this.meter.limit));
    const sent = request.system.length + request.user.length;
    try {
      const reply = await this.inner.complete(request);
      await this.meter.record(sent, reply.length);
      return reply;
    } catch (err) {
      await this.meter.record(sent, 0);
      throw err;
    }
  }
}
