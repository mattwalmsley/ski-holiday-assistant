import type { ProviderId } from "../types";
import type { RetryPolicy } from "./adapters";
import { ModelListError, type ListerConfig, type ModelInfo, type ModelLister } from "./models/types";

/** Why a key was not accepted, in terms the settings page can explain in plain words. */
export type KeyProblem =
  | "empty" // nothing to check yet (neutral, not an error)
  | "needsBaseUrl" // custom provider without an endpoint
  | "wrongProvider" // the key's shape belongs to another provider: not sent anywhere
  | "invalid" // the provider says the key is wrong
  | "forbidden" // the key is real but may not list/use models
  | "quota" // out of credit or rate-limited
  | "network" // couldn't reach the provider
  | "server" // the provider had a problem
  | "other";

export type KeyCheckResult =
  | { readonly ok: true; readonly models: readonly ModelInfo[] }
  | { readonly ok: false; readonly problem: KeyProblem; readonly status?: number; readonly looksLike?: ProviderId };

/**
 * Recognises keys whose prefix is distinctive enough to say which provider issued them. OpenAI and
 * DeepSeek both use a bare "sk-", so those are only told apart by OpenAI's project/service prefixes.
 */
export function guessKeyProvider(key: string): ProviderId | null {
  if (/^sk-ant-/.test(key)) return "anthropic";
  if (/^AIza[0-9A-Za-z_-]{20,}$/.test(key)) return "gemini";
  if (/^sk-(proj|svcacct|admin)-/.test(key)) return "openai";
  return null;
}

/**
 * Whether the key clearly belongs to another provider than `provider`: that provider when its shape
 * says which, "unknown" when it is only clearly not this provider's, null when it may be (custom
 * endpoints accept anything).
 */
export function keyBelongsElsewhere(provider: ProviderId, key: string): ProviderId | "unknown" | null {
  if (provider === "custom") return null;
  const guess = guessKeyProvider(key);
  if (guess && guess !== provider) return guess;
  // Anthropic keys always start sk-ant-; Gemini keys never start sk- (a bare sk- may be OpenAI or DeepSeek).
  if (provider === "anthropic" && /^sk-(?!ant-)/.test(key)) return "unknown";
  if (provider === "gemini" && /^sk-/.test(key)) return "unknown";
  return null;
}

export function problemForStatus(status: number | undefined): KeyProblem {
  if (status === undefined) return "other";
  if (status === 400 || status === 401) return "invalid"; // Gemini answers a bad key with 400 API_KEY_INVALID
  if (status === 403) return "forbidden";
  if (status === 402 || status === 429) return "quota"; // DeepSeek: 402 insufficient balance
  if (status >= 500) return "server";
  return "other";
}

const RETRYABLE: ReadonlySet<KeyProblem> = new Set(["network", "server"]);

const DEFAULT_RETRY: RetryPolicy = {
  maxAttempts: 2,
  baseDelayMs: 800,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/**
 * Checks a key with the cheapest authenticated call each provider has: listing its models. The key
 * is only ever sent to the provider it is entered for, and never logged, cached or put in a result.
 */
export class KeyChecker {
  constructor(
    private readonly makeLister: (config: ListerConfig) => ModelLister,
    private readonly retry: RetryPolicy = DEFAULT_RETRY,
  ) {}

  async check(config: ListerConfig): Promise<KeyCheckResult> {
    const key = config.apiKey.trim();
    if (!key) return { ok: false, problem: "empty" };
    if (config.provider === "custom" && !config.baseUrl) return { ok: false, problem: "needsBaseUrl" };
    const elsewhere = keyBelongsElsewhere(config.provider, key);
    if (elsewhere) return { ok: false, problem: "wrongProvider", ...(elsewhere === "unknown" ? {} : { looksLike: elsewhere }) };
    for (let attempt = 1; ; attempt++) {
      const result = await this.once({ ...config, apiKey: key });
      if (result.ok || !RETRYABLE.has(result.problem) || attempt >= this.retry.maxAttempts) return result;
      await this.retry.sleep(this.retry.baseDelayMs * 2 ** (attempt - 1));
    }
  }

  private async once(config: ListerConfig): Promise<KeyCheckResult> {
    try {
      return { ok: true, models: await this.makeLister(config).list() };
    } catch (err) {
      if (err instanceof ModelListError) {
        return err.status === undefined ? { ok: false, problem: "other" } : { ok: false, problem: problemForStatus(err.status), status: err.status };
      }
      // fetch rejects with a TypeError when the host can't be reached (offline, DNS, CORS, blocked).
      if (err instanceof TypeError) return { ok: false, problem: "network" };
      return { ok: false, problem: "other" };
    }
  }
}
