import type { KeyValueStore } from "../../schema/cache";
import type { ProviderId } from "../../types";
import { asNumber, asRecord, asString } from "../../util";
import type { ListerConfig, ModelInfo, ModelLister } from "./types";

export type ModelSource = "live" | "cache" | "fallback";

export interface ModelChoices {
  readonly models: readonly ModelInfo[];
  readonly source: ModelSource;
  /** Why the live list wasn't used (when source is "fallback"). */
  readonly problem?: string;
}

/** Used when a provider can't be asked (no key yet, offline, error). Best-effort, may go stale. */
export const FALLBACK_MODELS: Readonly<Record<ProviderId, readonly string[]>> = {
  anthropic: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
  openai: ["gpt-4o", "gpt-4o-mini"],
  gemini: ["gemini-2.0-flash", "gemini-2.0-flash-lite"],
  deepseek: ["deepseek-flash"],
  custom: [],
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Lists models live, caches the answer (never the key), and falls back to a curated list. */
export class ModelCatalog {
  constructor(
    private readonly makeLister: (config: ListerConfig) => ModelLister,
    private readonly cache: KeyValueStore,
    private readonly now: () => number = Date.now,
    private readonly ttlMs: number = DAY_MS,
  ) {}

  /** Stores a list fetched elsewhere (e.g. by a key check), so the dropdown needn't ask again. Never stores the key. */
  async remember(config: ListerConfig, models: readonly ModelInfo[]): Promise<void> {
    if (models.length > 0) await this.cache.set(this.cacheKey(config), { at: this.now(), models });
  }

  private cacheKey(config: ListerConfig): string {
    return `models:${config.provider}:${config.baseUrl ?? ""}`;
  }

  async get(config: ListerConfig, forceRefresh = false): Promise<ModelChoices> {
    const cacheKey = this.cacheKey(config);
    if (!forceRefresh) {
      const cached = this.readCache(await this.cache.get(cacheKey));
      if (cached) return { models: cached, source: "cache" };
    }
    if (!config.apiKey) return this.fallback(config.provider, "Add an API key to load the live model list.");
    try {
      const models = await this.makeLister(config).list();
      if (models.length === 0) return this.fallback(config.provider, "The provider returned no models.");
      await this.cache.set(cacheKey, { at: this.now(), models });
      return { models, source: "live" };
    } catch (err) {
      return this.fallback(config.provider, err instanceof Error ? err.message : String(err));
    }
  }

  private fallback(provider: ProviderId, problem: string): ModelChoices {
    return { models: FALLBACK_MODELS[provider].map((id) => ({ id, label: id })), source: "fallback", problem };
  }

  private readCache(raw: unknown): ModelInfo[] | null {
    const r = asRecord(raw);
    const at = asNumber(r?.["at"]);
    if (!r || at === null || this.now() - at > this.ttlMs || !Array.isArray(r["models"])) return null;
    const out: ModelInfo[] = [];
    for (const m of r["models"] as unknown[]) {
      const id = asString(asRecord(m)?.["id"]);
      if (id) out.push({ id, label: asString(asRecord(m)?.["label"]) ?? id });
    }
    return out.length > 0 ? out : null;
  }
}
