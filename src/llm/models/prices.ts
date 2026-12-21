import type { KeyValueStore } from "../../schema/cache";
import type { ProviderId } from "../../types";
import { asNumber, asRecord, asString, type Fetcher } from "../../util";
import type { ModelInfo, ModelPrice } from "./types";

/**
 * Prices are not in the code. None of the providers' own model lists (Gemini, Anthropic, OpenAI,
 * DeepSeek) returns prices, so they come live from OpenRouter's public model list, which prices
 * each provider's models in USD per token and needs no key. Nothing about the user is sent: it is
 * a plain GET. Cached for a day; when it can't be reached, models simply show no price.
 */
export const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";

/** OpenRouter's name for each provider's models (the part before the "/" in its ids). */
const VENDOR: Readonly<Record<ProviderId, string | null>> = {
  gemini: "google",
  anthropic: "anthropic",
  openai: "openai",
  deepseek: "deepseek",
  custom: null, // OpenAI-compatible routers price their own list (see listers.ts)
};

/** One priced model from the public list. */
export interface CatalogEntry {
  readonly vendor: string;
  /** Normalised id (see normaliseModelId). */
  readonly key: string;
  readonly input: number;
  readonly output: number;
  /** Whether the list says the model takes a reasoning/thinking setting; null when it doesn't say. */
  readonly reasons: boolean | null;
}

/** Where live prices come from; injectable so tests and offline runs use a fake. */
export interface PriceSource {
  entries(): Promise<readonly CatalogEntry[]>;
}

/**
 * The same model is spelt differently in different lists ("claude-sonnet-4.5" vs
 * "claude-sonnet-4-5", "models/gemini-x", dated snapshots): compare a normalised form.
 */
export function normaliseModelId(id: string): string {
  return id
    .toLowerCase()
    .replace(/^models\//, "")
    .replace(/^[a-z0-9-]+\//, "")
    .replace(/\./g, "-")
    .replace(/-(\d{8}|\d{4}-\d{2}-\d{2})$/, "");
}

/** USD per token as a string ("0.0000015") to USD per 1M tokens; negative ("-1" = varies) or unreadable = null. */
export function perMillion(value: unknown): number | null {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : asNumber(value);
  return n !== null && Number.isFinite(n) && n >= 0 ? Math.round(n * 1_000_000 * 1e6) / 1e6 : null;
}

/** Reads OpenRouter's /models reply; keeps text-output models with a real (non-zero) price. */
export function parseOpenRouterModels(body: unknown): CatalogEntry[] {
  const data = asRecord(body)?.["data"];
  const out: CatalogEntry[] = [];
  for (const item of Array.isArray(data) ? (data as unknown[]) : []) {
    const r = asRecord(item);
    const id = asString(r?.["id"]);
    if (!r || !id || id.includes(":")) continue; // ":free", ":thinking"... are variants, not the model
    const vendor = id.split("/")[0] ?? "";
    const pricing = asRecord(r["pricing"]);
    const input = perMillion(pricing?.["prompt"]);
    const output = perMillion(pricing?.["completion"]);
    if (input === null || output === null || input + output === 0) continue;
    const outputs = asRecord(r["architecture"])?.["output_modalities"];
    if (Array.isArray(outputs) && !outputs.includes("text")) continue;
    const params = r["supported_parameters"];
    const reasons = Array.isArray(params) ? params.includes("reasoning") : null;
    out.push({ vendor, key: normaliseModelId(id), input, output, reasons });
  }
  return out;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const CACHE_KEY = "prices:openrouter";

export class OpenRouterPriceSource implements PriceSource {
  private pending: Promise<readonly CatalogEntry[]> | null = null;

  constructor(
    private readonly fetcher: Fetcher,
    private readonly cache: KeyValueStore,
    private readonly now: () => number = Date.now,
    private readonly ttlMs: number = DAY_MS,
  ) {}

  /** The cached list when fresh, else a live fetch; an empty list when neither works (prices are optional). */
  entries(): Promise<readonly CatalogEntry[]> {
    this.pending ??= this.load().finally(() => { this.pending = null; });
    return this.pending;
  }

  private async load(): Promise<readonly CatalogEntry[]> {
    const cached = asRecord(await this.cache.get(CACHE_KEY).catch(() => undefined));
    const at = asNumber(cached?.["at"]);
    const stored = cached?.["entries"];
    if (at !== null && this.now() - at <= this.ttlMs && Array.isArray(stored)) return stored as CatalogEntry[];
    try {
      const response = await this.fetcher(OPENROUTER_MODELS_URL, { method: "GET" });
      if (!response.ok) throw new Error(String(response.status));
      const entries = parseOpenRouterModels((await response.json()) as unknown);
      if (entries.length > 0) await this.cache.set(CACHE_KEY, { at: this.now(), entries });
      return entries;
    } catch {
      return Array.isArray(stored) ? (stored as CatalogEntry[]) : []; // stale beats nothing
    }
  }
}

/** Adds live prices (and what the list knows about reasoning) to models their provider didn't price. */
export function withPrices(provider: ProviderId, models: readonly ModelInfo[], catalog: readonly CatalogEntry[]): ModelInfo[] {
  const vendor = VENDOR[provider];
  const byKey = new Map(catalog.filter((e) => e.vendor === vendor).map((e) => [e.key, e] as const));
  return models.map((m) => {
    const entry = byKey.get(normaliseModelId(m.id));
    if (!entry) return m;
    const price: ModelPrice = m.price ?? { input: entry.input, output: entry.output, source: "catalog" };
    const thinking = m.thinking?.supported != null || entry.reasons === null
      ? m.thinking
      : { supported: entry.reasons, levels: m.thinking?.levels ?? null };
    return { ...m, price, ...(thinking ? { thinking } : {}) };
  });
}

/**
 * A typical call here sends about three times as many tokens as it gets back (thinking included),
 * so that is how input and output prices are weighed against each other.
 */
export function typicalCost(price: ModelPrice): number {
  return price.input * 3 + price.output;
}

export interface DefaultChoice {
  readonly model: ModelInfo;
  /** price: cheapest known price; first: no prices known, so the provider's first listed model. */
  readonly basis: "price" | "first";
}

/** The provider default: the cheapest priced model listed, else the first one listed. */
export function pickDefaultModel(models: readonly ModelInfo[]): DefaultChoice | null {
  const priced = models.filter((m): m is ModelInfo & { price: ModelPrice } => m.price !== undefined && typicalCost(m.price) > 0);
  const best = [...priced].sort((a, b) => typicalCost(a.price) - typicalCost(b.price) || a.id.localeCompare(b.id))[0];
  if (best) return { model: best, basis: "price" };
  const first = models[0];
  return first ? { model: first, basis: "first" } : null;
}

/** "$1.50 / $7.50" per 1M tokens (input / output). */
export function formatPrice(price: ModelPrice): string {
  const usd = (n: number): string => `$${n < 1 ? n.toFixed(n < 0.1 ? 3 : 2) : n.toFixed(2)}`;
  return `${usd(price.input)} / ${usd(price.output)}`;
}
