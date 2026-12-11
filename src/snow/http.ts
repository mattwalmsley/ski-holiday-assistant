import { parseRetryAfter, type RetryPolicy } from "../llm/adapters";
import type { Fetcher } from "../util";

/** Why a request gave nothing usable. "not-found" is terminal; the rest mean "service unavailable". */
export type HttpFailureKind = "not-found" | "timeout" | "network" | "busy" | "http";

export class HttpFailure extends Error {
  constructor(readonly kind: HttpFailureKind, message: string, readonly status?: number) {
    super(message);
    this.name = "HttpFailure";
  }
}

export interface JsonClientOptions {
  /** Per-attempt timeout. */
  readonly timeoutMs: number;
  readonly retry: RetryPolicy;
}

/** 429 and 5xx are worth retrying (the same set the AI adapters retry); 404 and other 4xx are not. */
const TRANSIENT: ReadonlySet<number> = new Set([429, 500, 502, 503, 504]);

/**
 * GET-only JSON client with a per-attempt timeout and the AI adapters' retry approach: exponential backoff
 * with jitter, a server's Retry-After wins if longer, and no single wait above the policy's cap.
 */
export class JsonClient {
  constructor(private readonly fetcher: Fetcher, private readonly options: JsonClientOptions) {}

  async get(url: string): Promise<unknown> {
    const { retry } = this.options;
    for (let attempt = 1; ; attempt++) {
      let response: Response;
      try {
        response = await this.fetchWithTimeout(url);
      } catch (err) {
        const failure = err instanceof HttpFailure ? err : new HttpFailure("network", err instanceof Error ? err.message : String(err));
        if (attempt >= retry.maxAttempts) throw failure;
        await retry.sleep(this.delay(attempt, null));
        continue;
      }
      if (response.ok) {
        try {
          return (await response.json()) as unknown;
        } catch {
          throw new HttpFailure("http", "Reply was not JSON", response.status);
        }
      }
      if (response.status === 404) throw new HttpFailure("not-found", "Not found", 404);
      if (!TRANSIENT.has(response.status) || attempt >= retry.maxAttempts) {
        throw new HttpFailure(TRANSIENT.has(response.status) ? "busy" : "http", `HTTP ${response.status}`, response.status);
      }
      await retry.sleep(this.delay(attempt, parseRetryAfter(response.headers.get("retry-after"))));
    }
  }

  private async fetchWithTimeout(url: string): Promise<Response> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.options.timeoutMs);
    try {
      return await this.fetcher(url, { signal: controller.signal, headers: { Accept: "application/json" } });
    } catch (err) {
      if (timedOut) throw new HttpFailure("timeout", `No reply within ${Math.round(this.options.timeoutMs / 1000)} s`);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  private delay(attempt: number, retryAfterMs: number | null): number {
    const { baseDelayMs, jitter = 0, random = Math.random, maxDelayMs = 30_000 } = this.options.retry;
    const backoff = baseDelayMs * 2 ** (attempt - 1) * (1 + jitter * random());
    return Math.round(Math.min(maxDelayMs, Math.max(backoff, retryAfterMs ?? 0)));
  }
}
