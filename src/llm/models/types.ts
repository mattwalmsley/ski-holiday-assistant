import type { ProviderId } from "../../types";

/** USD per 1M tokens. `provider`: the list endpoint said so; `table`: our dated table (pricing.ts). */
export interface ModelPrice {
  readonly input: number;
  readonly output: number;
  readonly source: "provider" | "table";
}

export interface ModelInfo {
  /** The id to send to the provider. */
  readonly id: string;
  /** Friendlier name for the dropdown (falls back to the id). */
  readonly label: string;
  readonly price?: ModelPrice;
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
