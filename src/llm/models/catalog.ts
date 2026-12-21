import type { KeyValueStore } from "../../schema/cache";
import type { ProviderId } from "../../types";
import { asNumber, asRecord, asString } from "../../util";
import { withPrices, type PriceSource } from "./prices";
import type { ListerConfig, ModelInfo, ModelLister, ModelPrice, ThinkingInfo } from "./types";

export type ModelSource = "live" | "cache" | "unavailable";

export interface ModelChoices {
  readonly models: readonly ModelInfo[];
  readonly source: ModelSource;
  /** Why no list could be loaded (when source is "unavailable"). */
  readonly problem?: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Lists models live and caches the answer (never the key). There is no built-in list: when the
 * provider can't be asked, the list is empty and the user can type a model name. Prices come from
 * an optional live PriceSource and are re-applied on every read, so they are never older than it.
 */
export class ModelCatalog {
  constructor(
    private readonly makeLister: (config: ListerConfig) => ModelLister,
    private readonly cache: KeyValueStore,
    private readonly now: () => number = Date.now,
    private readonly ttlMs: number = DAY_MS,
    private readonly prices: PriceSource | null = null,
  ) {}

  /** Stores a list fetched elsewhere (e.g. by a key check), so the dropdown needn't ask again. Never stores the key. */
  async remember(config: ListerConfig, models: readonly ModelInfo[]): Promise<void> {
    if (models.length > 0) await this.cache.set(this.cacheKey(config), { at: this.now(), models: models.map(stripCatalogPrice) });
  }

  /** Adds live prices to a list (e.g. one a key check just fetched). */
  async priced(provider: ProviderId, models: readonly ModelInfo[]): Promise<ModelInfo[]> {
    const entries = this.prices ? await this.prices.entries().catch(() => []) : [];
    return withPrices(provider, models, entries);
  }

  private cacheKey(config: ListerConfig): string {
    return `models:${config.provider}:${config.baseUrl ?? ""}`;
  }

  async get(config: ListerConfig, forceRefresh = false): Promise<ModelChoices> {
    const cacheKey = this.cacheKey(config);
    if (!forceRefresh) {
      const cached = this.readCache(await this.cache.get(cacheKey));
      if (cached) return { models: await this.priced(config.provider, cached), source: "cache" };
    }
    if (!config.apiKey) return { models: [], source: "unavailable", problem: "Add an API key to load the live model list." };
    try {
      const models = await this.makeLister(config).list();
      if (models.length === 0) return { models: [], source: "unavailable", problem: "The provider returned no models." };
      await this.cache.set(cacheKey, { at: this.now(), models });
      return { models: await this.priced(config.provider, models), source: "live" };
    } catch (err) {
      return { models: [], source: "unavailable", problem: err instanceof Error ? err.message : String(err) };
    }
  }

  private readCache(raw: unknown): ModelInfo[] | null {
    const r = asRecord(raw);
    const at = asNumber(r?.["at"]);
    if (!r || at === null || this.now() - at > this.ttlMs || !Array.isArray(r["models"])) return null;
    const out: ModelInfo[] = [];
    for (const m of r["models"] as unknown[]) {
      const rec = asRecord(m);
      const id = asString(rec?.["id"]);
      if (!rec || !id) continue;
      const price = readPrice(rec["price"]);
      const thinking = readThinking(rec["thinking"]);
      out.push({ id, label: asString(rec["label"]) ?? id, ...(price ? { price } : {}), ...(thinking ? { thinking } : {}) });
    }
    return out.length > 0 ? out : null;
  }
}

/** Catalogue prices are re-applied fresh on read, so only the provider's own prices are cached with the list. */
function stripCatalogPrice(m: ModelInfo): ModelInfo {
  if (m.price?.source !== "catalog") return m;
  const { price: _price, ...rest } = m;
  return rest;
}

function readPrice(raw: unknown): ModelPrice | null {
  const p = asRecord(raw);
  const input = asNumber(p?.["input"]);
  const output = asNumber(p?.["output"]);
  return input !== null && output !== null && p?.["source"] === "provider" ? { input, output, source: "provider" } : null;
}

function readThinking(raw: unknown): ThinkingInfo | null {
  const t = asRecord(raw);
  if (!t) return null;
  const supported = typeof t["supported"] === "boolean" ? t["supported"] : null;
  const levels = Array.isArray(t["levels"]) ? (t["levels"] as unknown[]).filter((l): l is string => typeof l === "string") : null;
  return { supported, levels };
}
