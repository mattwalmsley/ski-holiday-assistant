import type { ProviderId } from "../../types";

/** USD per 1M tokens. `provider`: the model list itself said so; `catalog`: the live public price list (prices.ts). */
export interface ModelPrice {
  readonly input: number;
  readonly output: number;
  readonly source: "provider" | "catalog";
}

/**
 * What the model list says about thinking. `supported`: null when the list doesn't say.
 * `levels`: the effort/thinking levels the provider reports for this model, in its order; null when not reported.
 */
export interface ThinkingInfo {
  readonly supported: boolean | null;
  readonly levels: readonly string[] | null;
}

export interface ModelInfo {
  /** The id to send to the provider. */
  readonly id: string;
  /** Friendlier name for the dropdown (falls back to the id). */
  readonly label: string;
  readonly price?: ModelPrice;
  readonly thinking?: ThinkingInfo;
}

/** Lists the chat models a provider offers to this API key. One implementation per provider. */
export interface ModelLister {
  list(): Promise<readonly ModelInfo[]>;
}

export interface ListerConfig {
  readonly provider: ProviderId;
  readonly apiKey: string;
  readonly baseUrl?: string;
}

export class ModelListError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "ModelListError";
  }
}
