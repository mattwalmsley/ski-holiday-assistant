import type { ClimateHint, ResortDataSource } from "../climate/openMeteo";
import type { ElevationSource, ResortClimate, SnowSureSnapshot, SnowSureStatus } from "../types";
import type { SnowDataSource, SnowSourceResult } from "./source";

/** Altitude sources SnowSure's resort data is allowed to replace when choosing the downscaling height. */
const WEAKER_THAN_SNOWSURE: ReadonlySet<ElevationSource> = new Set(["llm-estimate", "geocoder", "unknown"]);

/**
 * Open-Meteo plus an optional supplementary source (SnowSure). Open-Meteo always runs and stays the base:
 * the supplement can only add inputs (its snowfall norm, altitudes, coordinates when none are known, current
 * conditions), never remove them. Provenance is kept by storing the supplement's snapshot next to the
 * Open-Meteo data, and the score marks which source supplied each input (see docs/snow-score.md).
 * If the supplement is off, down or doesn't know the resort, the result is Open-Meteo's alone.
 */
export class CompositeSnowSource implements ResortDataSource {
  constructor(private readonly base: ResortDataSource, private readonly extra: SnowDataSource) {}

  async lookup(resortQuery: string, month: number, hint: ClimateHint = {}): Promise<ResortClimate | null> {
    const result: SnowSourceResult = await this.extra.lookup(resortQuery, month)
      .catch((err: unknown) => ({ kind: "unavailable" as const, reason: err instanceof Error ? err.message : String(err) }));
    const snapshot = result.kind === "found" ? result.snapshot : null;
    const status: SnowSureStatus = result.kind === "found" ? "used" : result.kind;

    const climate = await this.base.lookup(resortQuery, month, snapshot ? improveHint(hint, snapshot) : hint).catch(() => null);
    if (climate) return { ...climate, ...(snapshot ? { snowSure: snapshot } : {}), snowSureStatus: status };
    // Open-Meteo had nothing: SnowSure alone is still worth a (partial) score when it placed the resort.
    if (snapshot && snapshot.latitude !== null && snapshot.longitude !== null) {
      return {
        resort: snapshot.name,
        latitude: snapshot.latitude,
        longitude: snapshot.longitude,
        elevationM: snapshot.topM,
        month,
        years: [],
        locationConfidence: "likely",
        snowSure: snapshot,
        snowSureStatus: status,
      };
    }
    return null;
  }
}

/** SnowSure's coordinates fill a gap (never replace curated ones); its top altitude beats a guess. */
function improveHint(hint: ClimateHint, s: SnowSureSnapshot): ClimateHint {
  const hasCoords = hint.latitude !== undefined && hint.longitude !== undefined;
  const useCoords = !hasCoords && s.latitude !== null && s.longitude !== null;
  const useTop = s.topM !== null && (hint.elevationM == null || WEAKER_THAN_SNOWSURE.has(hint.elevationSource ?? "unknown"));
  return {
    ...hint,
    ...(useCoords ? { latitude: s.latitude ?? 0, longitude: s.longitude ?? 0, locationConfidence: "likely" as const } : {}),
    ...(useTop ? { elevationM: s.topM, elevationSource: "snowsure" as const } : {}),
  };
}
