import type {
  ClimateYear, ElevationInfo, SnowAssessment, SnowScoreBreakdown, SnowScoreComponent,
} from "../types";

/** Everything the deterministic score depends on. Same input, same output: no clock, no I/O. */
export interface SnowScoreInput {
  readonly elevation: ElevationInfo;
  readonly years: readonly ClimateYear[];
}

export interface ScoreCalculator {
  calculate(input: SnowScoreInput): SnowScoreBreakdown;
}

export const SNOW_SCORE_VERSION = "snow-score/1";

type ComponentId = SnowScoreComponent["id"];

/** A linear ramp: `worst` maps to 0, `best` to 1, clamped. */
interface Ramp {
  readonly worst: number;
  readonly best: number;
}

interface ComponentSpec {
  readonly id: ComponentId;
  readonly label: string;
  readonly unit: string;
  readonly weight: number;
  readonly ramp: Ramp;
}

/**
 * Weights and ranges for snow-score/1. Change these only together with SNOW_SCORE_VERSION.
 * Ranges are tuned for Alpine winter months; see docs/snow-score.md for the reasoning.
 */
export const SNOW_SCORE_SPECS: readonly ComponentSpec[] = [
  { id: "altitude", label: "Top-station altitude", unit: "m", weight: 0.25, ramp: { worst: 1200, best: 3200 } },
  { id: "coldDays", label: "Days below freezing", unit: "%", weight: 0.2, ramp: { worst: 20, best: 90 } },
  { id: "snowfall", label: "Monthly snowfall", unit: "cm", weight: 0.2, ramp: { worst: 20, best: 150 } },
  { id: "snowCover", label: "Days with snow on the ground", unit: "%", weight: 0.2, ramp: { worst: 30, best: 100 } },
  { id: "freezingLevel", label: "Freezing level vs resort base", unit: "m", weight: 0.15, ramp: { worst: -800, best: 400 } },
];

const round1 = (n: number): number => Math.round(n * 10) / 10;
const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

function normalise(value: number, ramp: Ramp): number {
  return clamp((value - ramp.worst) / (ramp.best - ramp.worst), 0, 1);
}

function mean(values: readonly number[]): number | null {
  return values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length;
}

const sourceNote = (e: ElevationInfo): string =>
  e.referenceSource === "resort-facts" ? "verified" : e.referenceSource === "llm-estimate" ? "AI estimate, unverified"
    : e.referenceSource === "geocoder" ? "town altitude, top unknown" : "unknown";

/**
 * Deterministic snow-reliability score. Each component maps one measured input onto 0..1;
 * the score is 1 + 9 x (weighted mean over the components that have data).
 */
export class DeterministicSnowScoreCalculator implements ScoreCalculator {
  constructor(private readonly specs: readonly ComponentSpec[] = SNOW_SCORE_SPECS) {}

  calculate(input: SnowScoreInput): SnowScoreBreakdown {
    const raw = this.measure(input);
    const available = this.specs.filter((s) => raw[s.id].value !== null);
    const coverage = available.reduce((a, s) => a + s.weight, 0);

    const components: SnowScoreComponent[] = this.specs.map((spec) => {
      const { value, detail } = raw[spec.id];
      const normalised = value === null ? null : normalise(value, spec.ramp);
      const points = normalised === null || coverage === 0 ? 0 : (9 * spec.weight * normalised) / coverage;
      return {
        id: spec.id, label: spec.label, unit: spec.unit, weight: spec.weight, detail,
        value: value === null ? null : round1(value),
        normalised: normalised === null ? null : round3(normalised),
        points: round1(points),
      };
    });

    const score = coverage === 0
      ? null
      : round1(1 + (9 * available.reduce((a, s) => a + s.weight * normalise(raw[s.id].value ?? 0, s.ramp), 0)) / coverage);

    return {
      version: SNOW_SCORE_VERSION,
      score,
      coverage: round3(coverage),
      components,
      elevation: input.elevation,
      yearsUsed: input.years.length,
      summary: this.summarise(components, score),
    };
  }

  private measure(input: SnowScoreInput): Record<ComponentId, { value: number | null; detail: string }> {
    const { elevation, years } = input;
    const withDays = years.filter((y) => y.days > 0);
    const coldShare = mean(withDays.map((y) => (100 * y.daysBelowFreezing) / y.days));
    const snowfall = mean(years.map((y) => y.snowfallCm));
    const coverYears = withDays.filter((y): y is ClimateYear & { daysWithSnowDepth: number } => y.daysWithSnowDepth !== null);
    const coverShare = mean(coverYears.map((y) => (100 * y.daysWithSnowDepth) / y.days));
    const flYears = years.map((y) => y.meanFreezingLevelM).filter((v): v is number => v !== null);
    const freezingLevel = mean(flYears);
    const margin = freezingLevel === null || elevation.baseM === null ? null : elevation.baseM - freezingLevel;
    const n = years.length;
    const yrs = `${n} year${n === 1 ? "" : "s"}`;

    return {
      altitude: {
        value: elevation.referenceM,
        detail: elevation.referenceM === null ? "Altitude unknown"
          : `Top station ${Math.round(elevation.referenceM)} m (${sourceNote(elevation)})`,
      },
      coldDays: {
        value: coldShare,
        detail: coldShare === null ? "No temperature data" : `${Math.round(coldShare)}% of days below 0 °C at the top, over ${yrs}`,
      },
      snowfall: {
        value: snowfall,
        detail: snowfall === null ? "No snowfall data" : `${Math.round(snowfall)} cm of snowfall in the month on average, over ${yrs}`,
      },
      snowCover: {
        value: coverShare,
        detail: coverShare === null ? "No snow-depth data"
          : `${Math.round(coverShare)}% of days with at least ${SNOW_DEPTH_THRESHOLD_M * 100} cm modelled snow depth`,
      },
      freezingLevel: {
        value: margin,
        detail: margin === null || freezingLevel === null
          ? "Freezing level or resort base unknown"
          : `Mean freezing level about ${Math.round(freezingLevel)} m, ${Math.abs(Math.round(margin))} m ${margin >= 0 ? "below" : "above"} the ${Math.round(elevation.baseM ?? 0)} m base`,
      },
    };
  }

  private summarise(components: readonly SnowScoreComponent[], score: number | null): string {
    if (score === null) return "No snow or altitude data, so no base score.";
    const measured = components.filter((c) => c.normalised !== null);
    const strong = measured.filter((c) => (c.normalised ?? 0) >= 0.66).map((c) => c.label.toLowerCase());
    const weak = measured.filter((c) => (c.normalised ?? 0) < 0.33).map((c) => c.label.toLowerCase());
    const parts: string[] = [];
    if (strong.length > 0) parts.push(`helped by ${strong.join(", ")}`);
    if (weak.length > 0) parts.push(`held back by ${weak.join(", ")}`);
    const missing = components.length - measured.length;
    const tail = missing > 0 ? ` ${missing} input${missing === 1 ? "" : "s"} missing.` : "";
    return `Base score ${score}/10${parts.length > 0 ? `, ${parts.join("; ")}` : ""}.${tail}`;
  }
}

/** Snow depth (metres) that counts as "snow on the ground" for skiing. */
export const SNOW_DEPTH_THRESHOLD_M = 0.3;

/** The AI may move the deterministic score by at most this many points either way. */
export const MAX_SNOW_ADJUSTMENT = 1.5;

/**
 * Combine the deterministic breakdown with the AI's reply. With a base score, the AI's adjustment is
 * clamped to ±maxAdjustment and its own absolute score is ignored; without one, its score is used as is.
 */
export function combineSnowScore(
  breakdown: SnowScoreBreakdown | null,
  llm: { readonly adjustment: number | null; readonly score: number | null; readonly reason: string },
  maxAdjustment: number = MAX_SNOW_ADJUSTMENT,
): SnowAssessment | null {
  const base = breakdown?.score ?? null;
  if (base === null) {
    if (llm.score === null) return null;
    const finalScore = round1(clamp(llm.score, 1, 10));
    return {
      method: "llm-only", baseScore: null, adjustment: 0, maxAdjustment, finalScore,
      adjustmentReason: llm.reason, breakdown: null,
    };
  }
  const adjustment = round1(clamp(llm.adjustment ?? 0, -maxAdjustment, maxAdjustment));
  return {
    method: "deterministic+llm",
    baseScore: base,
    adjustment,
    maxAdjustment,
    finalScore: round1(clamp(base + adjustment, 1, 10)),
    adjustmentReason: llm.reason,
    breakdown,
  };
}
