import type { ProviderId } from "../../types";

export interface ModelInfo {
  /** The id to send to the provider. */
  readonly id: string;
  /** Friendlier name for the dropdown (falls back to the id). */
  readonly label: string;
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
