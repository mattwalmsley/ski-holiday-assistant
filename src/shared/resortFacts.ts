/**
 * Curated, offline facts about a ski resort. Stable contract: the scoring engine consumes this,
 * so add optional fields rather than changing existing ones.
 *
 * Altitudes are metres above sea level. `null` means "not confidently known" – never a guess.
 */
export interface ResortFacts {
  /** Stable slug, e.g. "val-thorens". */
  readonly id: string;
  /** Canonical resort name, e.g. "Val Thorens". */
  readonly name: string;
  /** ISO 3166-1 alpha-2 country code, e.g. "FR". */
  readonly country: string;
  /** Linked ski area the resort belongs to, e.g. "Les 3 Vallées"; null when stand-alone. */
  readonly skiArea: string | null;
  readonly latitude: number;
  readonly longitude: number;
  /** Altitude of the resort village (where the accommodation is). */
  readonly villageAltitudeM: number | null;
  /** Lowest lift-served point of the ski area reachable from the resort. */
  readonly baseAltitudeM: number | null;
  /** Highest lift-served point of the ski area reachable from the resort. */
  readonly topAltitudeM: number | null;
  /** topAltitudeM - baseAltitudeM when both are known. */
  readonly verticalDropM: number | null;
  /** Lift-served glacier skiing in the ski area. */
  readonly glacier: boolean;
  /** Share of pistes covered by snowmaking, 0-100; null when unknown. */
  readonly snowmakingPercent: number | null;
  /** Where the figures come from and whether they were re-checked. */
  readonly source: string;
}

/** Looks resorts up from free-text booking-site locations ("Le Corbier, Les Sybelles, France"). */
export interface ResortFactsProvider {
  /** Undefined when the resort is not in the dataset – callers fall back to (unverified) LLM knowledge. */
  find(locationText: string): ResortFacts | undefined;
}
