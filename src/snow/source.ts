import type { SnowSureSnapshot } from "../types";

/**
 * A supplementary snow-data source that sits beside Open-Meteo (see CompositeSnowSource).
 * Implementations never throw for expected failures: they say why they had nothing.
 */
export interface SnowDataSource {
  /** Short id used in debug logs, e.g. "snowsure". */
  readonly id: string;
  lookup(location: string, month: number): Promise<SnowSourceResult>;
}

export type SnowSourceResult =
  /** The source knows the resort. Any field of the snapshot may still be null (partial data). */
  | { readonly kind: "found"; readonly snapshot: SnowSureSnapshot }
  /** The source answered but has no resort matching the location. */
  | { readonly kind: "unknown-resort" }
  /** Timeout, network error, 5xx or rate limit after retries: Open-Meteo carries on alone. */
  | { readonly kind: "unavailable"; readonly reason: string }
  /** Switched off in Settings, or its host permission was not granted. */
  | { readonly kind: "off" };

/** Used when no supplementary source is configured, and in tests. */
export class NoSnowDataSource implements SnowDataSource {
  readonly id = "none";
  async lookup(): Promise<SnowSourceResult> {
    return { kind: "off" };
  }
}
