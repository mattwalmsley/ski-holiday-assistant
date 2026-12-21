import type { ProviderId } from "../../types";
import type { ModelInfo, ModelPrice } from "./types";

/**
 * Why a small price table exists at all: none of the model-list endpoints we use returns prices
 * (Gemini `models.list`, Anthropic `/v1/models`, OpenAI and DeepSeek `/models`). Only some
 * OpenAI-compatible routers (OpenRouter) do; their prices win over this table.
 *
 * Standard paid tier, USD per 1M tokens, text, short prompts. Output includes thinking tokens.
 * Prices change: this table is a best effort as of PRICES_CHECKED and only decides which model is
 * the default. Users can always choose another model.
 */
export const PRICES_CHECKED = "2026-12-21";

type Table = Readonly<Record<string, readonly [input: number, output: number]>>;

const TABLE: Readonly<Partial<Record<ProviderId, Table>>> = {
  // https://ai.google.dev/gemini-api/docs/pricing (Gemini 4 / helium rates from the user's console copy and a price tracker).
  gemini: {
    "gemini-helium": [1.5, 7.5],
    "gemini-4-hydrogen": [1.5, 7.5],
    "gemini-4-neon": [3, 15],
    "gemini-4-carbon": [4, 20],
    "gemini-4-argon": [4, 20],
    "gemini-3.8-flash": [0.75, 3.75], // announced to rise to 1.50 / 7.50 on 2027-01-01
    "gemini-3.6-flash": [0.75, 3.75], // announced to rise to 1.50 / 7.50 on 2027-01-01
    "gemini-3.5-flash": [1.5, 9],
    "gemini-3.5-flash-lite": [0.3, 2.5],
    "gemini-3.1-flash-lite": [0.25, 1.5],
    "gemini-3.1-pro-preview": [2, 12],
    "gemini-3-flash-preview": [0.5, 3],
    "gemini-2.5-pro": [1.25, 10],
    "gemini-2.5-flash": [0.3, 2.5],
    "gemini-2.5-flash-lite": [0.1, 0.4],
  },
  // https://platform.claude.com pricing (Claude API skill reference, cached 2026-11-03).
  anthropic: {
    "claude-haiku-5-5": [0.1, 0.5],
    "claude-haiku-4-5": [1, 5],
    "claude-sonnet-5-5": [2, 10],
    "claude-sonnet-5": [2, 10],
    "claude-sonnet-4-6": [3, 15],
    "claude-opus-5-5": [4, 20],
    "claude-opus-5": [5, 25],
    "claude-opus-4-8": [5, 25],
    "claude-opus-4-7": [5, 25],
    "claude-opus-4-6": [5, 25],
    "claude-fable-5-2": [8, 40],
    "claude-fable-5-1": [10, 50],
    "claude-fable-5": [10, 50],
  },
  // https://developers.openai.com/api/docs/pricing
  openai: {
    "gpt-6-luna": [0.1, 0.5],
    "gpt-6.1-terra": [1, 5],
    "gpt-6.2-sol": [2, 10],
    "gpt-6.1-sol": [2, 10],
    "gpt-6-sol": [2, 10],
    "gpt-6.3-astra": [8, 40],
    "gpt-6.2-astra": [8, 40],
    "gpt-6-astra": [10, 50],
    "gpt-5.6-luna": [0.2, 1.2],
    "gpt-5.6-terra": [2, 12],
    "gpt-5.6-sol": [5, 30],
    "gpt-5.5": [5, 30],
    "gpt-5.4": [2.5, 15],
    "gpt-5.4-mini": [0.75, 4.5],
    "gpt-5.4-nano": [0.2, 1.25],
    "gpt-5.2": [1.75, 14],
    "gpt-5.1": [1.25, 10],
    "gpt-4.1": [2, 8],
    "gpt-4.1-mini": [0.4, 1.6],
    "gpt-4o": [2.5, 10],
    "gpt-4o-mini": [0.15, 0.6],
  },
  // https://api-docs.deepseek.com/quick_start/pricing (peak-hour rates; off-peak is half).
  deepseek: {
    "deepseek-flash": [0.3, 1.2],
    "deepseek-v4-pro": [1.32, 3.96],
  },
};

/** Retired or announced-for-shutdown models: listed by some keys, never picked as the default. */
const RETIRED = /^(gemini-(1\.|2\.0)|gemini-4-argon|gpt-3\.5|gpt-4-|gpt-4$|claude-(3|2|instant))/i;

/** Model names that are not general text/chat models (or are previews and experiments). */
const NOT_FOR_TEXT =
  /(embed|whisper|tts|dall-e|moderation|transcri|realtime|audio|image|imagen|veo|lyria|search|instruct|aqa|-live|robotics|computer-use|vision|guard|codex|preview|-exp|:free|deep-research)/i;

/** A model this app may pick by itself: a current, general text model. */
export function isDefaultCandidate(id: string): boolean {
  return !RETIRED.test(id) && !NOT_FOR_TEXT.test(id);
}

/** The table's price for this model (exact id; dated snapshots such as -2026-04-01 match their base id). */
export function tablePrice(provider: ProviderId, id: string): ModelPrice | undefined {
  const table = TABLE[provider === "custom" ? "openai" : provider];
  if (!table) return undefined;
  const bare = id.replace(/^models\//, "").toLowerCase();
  const entry = table[bare] ?? table[bare.replace(/-\d{4}-?\d{2}-?\d{2}$/, "")];
  return entry ? { input: entry[0], output: entry[1], source: "table" } : undefined;
}

/** Adds table prices to models the provider didn't price itself. */
export function withPrices(provider: ProviderId, models: readonly ModelInfo[]): ModelInfo[] {
  return models.map((m) => {
    if (m.price) return m;
    const price = tablePrice(provider, m.id);
    return price ? { ...m, price } : m;
  });
}

/**
 * A typical call here sends about three times as many tokens as it gets back (thinking included),
 * so that is how input and output prices are weighed against each other.
 */
export function typicalCost(price: ModelPrice): number {
  return price.input * 3 + price.output;
}

/** Cheap-sounding family names, for when no price is known at all. Lower is cheaper. */
function nameTier(id: string): number {
  if (/(nano|lite|luna|haiku|mini|small|tiny|\b[1-9]b\b)/i.test(id)) return 0;
  if (/(flash|terra|sonnet|medium|helium|hydrogen)/i.test(id)) return 1;
  return 2;
}

export interface DefaultChoice {
  readonly model: ModelInfo;
  /** price: cheapest known price; name: no prices known, guessed from the name; first: nothing to go on. */
  readonly basis: "price" | "name" | "first";
}

/**
 * The provider default: the cheapest current text model among those listed. Models without a
 * known price are only considered when none has one (then by name), so an unpriced model never
 * wins over a priced one by accident.
 */
export function pickDefaultModel(provider: ProviderId, models: readonly ModelInfo[]): DefaultChoice | null {
  const candidates = withPrices(provider, models).filter((m) => isDefaultCandidate(m.id));
  if (candidates.length === 0) return null;
  const priced = candidates.filter((m): m is ModelInfo & { price: ModelPrice } => m.price !== undefined && typicalCost(m.price) > 0);
  if (priced.length > 0) {
    const best = [...priced].sort((a, b) => typicalCost(a.price) - typicalCost(b.price) || a.id.localeCompare(b.id))[0];
    if (best) return { model: best, basis: "price" };
  }
  const tiers = candidates.map((m) => nameTier(m.id));
  const lowest = Math.min(...tiers);
  const byName = candidates[tiers.indexOf(lowest)];
  if (byName && lowest < 2) return { model: byName, basis: "name" };
  const first = candidates[0];
  return first ? { model: first, basis: "first" } : null;
}

/** "$1.50 / $7.50" per 1M tokens (input / output). */
export function formatPrice(price: ModelPrice): string {
  const usd = (n: number): string => `$${n < 1 ? n.toFixed(n < 0.1 ? 3 : 2) : n.toFixed(2)}`;
  return `${usd(price.input)} / ${usd(price.output)}`;
}
