import { describe, expect, it } from "vitest";
import { LlmAltitudeEstimator, resolveElevation } from "../src/score/elevation";
import {
  combineSnowScore, DeterministicSnowScoreCalculator, SNOW_SCORE_SPECS, SNOW_SCORE_VERSION, type SnowScoreInput,
} from "../src/score/snowScore";
import type { ResortFacts } from "../src/shared/resortFacts";
import type { ClimateYear, ElevationInfo } from "../src/types";
import { ScriptedLlm } from "./helpers";

const verified = (referenceM: number | null, baseM: number | null): ElevationInfo => ({
  referenceM, referenceSource: referenceM === null ? "unknown" : "resort-facts",
  baseM, baseSource: baseM === null ? "unknown" : "resort-facts", verified: referenceM !== null,
});

const year = (y: number, over: Partial<ClimateYear> = {}): ClimateYear => ({
  year: y, snowfallCm: 85, meanTempC: -4, daysBelowFreezing: 24, days: 31, daysWithSnowDepth: 28, meanFreezingLevelM: 1400, ...over,
});

/** A high Alpine resort in March: fixed fixture, hand-checked numbers below. */
const HIGH: SnowScoreInput = {
  elevation: verified(3200, 1800),
  years: [year(2021), year(2022, { snowfallCm: 45, daysBelowFreezing: 18, daysWithSnowDepth: 20, meanFreezingLevelM: 2000 }), year(2023)],
};

const calc = new DeterministicSnowScoreCalculator();

describe("DeterministicSnowScoreCalculator", () => {
  it("scores a fixed input to a hand-checked value with a full breakdown", () => {
    const b = calc.calculate(HIGH);
    // altitude 3200 -> 1.0; cold 71.0% -> 0.728; snowfall 71.7 cm -> 0.397;
    // cover 81.7% -> 0.739; freezing level 1600 m, 200 m below the 1800 m base -> 0.833.
    // 1 + 9 x (0.25 + 0.1456 + 0.0795 + 0.1478 + 0.125) = 7.7
    expect(b.score).toBe(7.7);
    expect(b.version).toBe(SNOW_SCORE_VERSION);
    expect(b.coverage).toBe(1);
    expect(b.yearsUsed).toBe(3);
    expect(b.components.map((c) => [c.id, c.value, c.normalised, c.points])).toEqual([
      ["altitude", 3200, 1, 2.3],
      ["coldDays", 71, 0.728, 1.3],
      ["snowfall", 71.7, 0.397, 0.7],
      ["snowCover", 81.7, 0.739, 1.3],
      ["freezingLevel", 200, 0.833, 1.1],
    ]);
    expect(b.components[0]?.detail).toBe("Top station 3200 m (verified)");
    expect(b.components[4]?.detail).toContain("200 m below the 1800 m base");
    expect(b.summary).toBe("Base score 7.7/10, helped by top-station altitude, days below freezing, days with snow on the ground, freezing level vs resort base.");
  });

  it("is reproducible: same input, same output, and does not depend on year order", () => {
    const a = calc.calculate(HIGH);
    expect(calc.calculate(HIGH)).toEqual(a);
    expect(calc.calculate({ ...HIGH, years: [...HIGH.years].reverse() })).toEqual(a);
  });

  it("weights sum to 1 and component points add up to score - 1", () => {
    expect(SNOW_SCORE_SPECS.reduce((s, c) => s + c.weight, 0)).toBeCloseTo(1, 10);
    const b = calc.calculate(HIGH);
    const points = b.components.reduce((s, c) => s + c.points, 0);
    expect(Math.abs(points - ((b.score ?? 0) - 1))).toBeLessThanOrEqual(0.25); // per-component rounding only
  });

  it("scores a low, warm resort near the floor and says what held it back", () => {
    const b = calc.calculate({
      elevation: verified(1100, 900),
      years: [year(2023, { snowfallCm: 10, daysBelowFreezing: 3, daysWithSnowDepth: 2, meanFreezingLevelM: 2200 })],
    });
    expect(b.score).toBe(1);
    expect(b.summary).toContain("held back by top-station altitude");
  });

  it("renormalises over the inputs it has and reports the coverage", () => {
    const b = calc.calculate({
      elevation: verified(3200, null),
      years: [year(2023, { daysWithSnowDepth: null })],
    });
    expect(b.coverage).toBe(0.65);
    expect(b.components.find((c) => c.id === "snowCover")).toMatchObject({ value: null, normalised: null, points: 0 });
    expect(b.components.find((c) => c.id === "freezingLevel")?.detail).toBe("Freezing level or resort base unknown");
    expect(b.summary).toContain("2 inputs missing");
  });

  it("returns a null score when nothing could be measured", () => {
    const b = calc.calculate({ elevation: verified(null, null), years: [] });
    expect(b.score).toBeNull();
    expect(b.coverage).toBe(0);
    expect(b.summary).toContain("no base score");
  });

  it("is monotonic: more altitude or more snow never lowers the score", () => {
    const at = (m: number): number | null => calc.calculate({ ...HIGH, elevation: verified(m, 1800) }).score;
    expect(at(1500) ?? 0).toBeLessThan(at(2500) ?? 0);
    const snowier = calc.calculate({ ...HIGH, years: HIGH.years.map((y) => ({ ...y, snowfallCm: y.snowfallCm + 40 })) });
    expect(snowier.score ?? 0).toBeGreaterThan(calc.calculate(HIGH).score ?? 0);
  });

  it("marks unverified altitudes in the breakdown", () => {
    const b = calc.calculate({ ...HIGH, elevation: { ...verified(2400, 1200), referenceSource: "llm-estimate", verified: false } });
    expect(b.components[0]?.detail).toBe("Top station 2400 m (AI estimate, unverified)");
    expect(b.elevation.verified).toBe(false);
  });
});

describe("combineSnowScore", () => {
  const breakdown = calc.calculate(HIGH);

  it("clamps the adjustment to the bounded range and ignores the AI's absolute score", () => {
    expect(combineSnowScore(breakdown, { adjustment: 5, score: 1, reason: "glacier" })).toMatchObject({
      method: "deterministic+llm", baseScore: 7.7, adjustment: 1.5, finalScore: 9.2, adjustmentReason: "glacier",
    });
    expect(combineSnowScore(breakdown, { adjustment: -9, score: null, reason: "" })?.finalScore).toBe(6.2);
    expect(combineSnowScore(breakdown, { adjustment: null, score: 3, reason: "" })?.finalScore).toBe(7.7);
  });

  it("keeps the final score within 1-10", () => {
    const top = calc.calculate({ elevation: verified(3800, 2500), years: [year(2023, { snowfallCm: 300, daysBelowFreezing: 31, daysWithSnowDepth: 31, meanFreezingLevelM: 1000 })] });
    expect(top.score).toBe(10);
    expect(combineSnowScore(top, { adjustment: 1.5, score: null, reason: "" })?.finalScore).toBe(10);
  });

  it("uses the AI's score only when there is no base score, and drops verdicts with neither", () => {
    const none = calc.calculate({ elevation: verified(null, null), years: [] });
    expect(combineSnowScore(none, { adjustment: 1, score: 12, reason: "r" })).toMatchObject({ method: "llm-only", finalScore: 10, breakdown: null });
    expect(combineSnowScore(null, { adjustment: 1, score: null, reason: "" })).toBeNull();
  });
});

describe("resolveElevation", () => {
  const facts: ResortFacts = {
    id: "x", name: "X", country: "FR", skiArea: null, latitude: 45, longitude: 6, villageAltitudeM: 1650,
    baseAltitudeM: null, topAltitudeM: null, verticalDropM: null, glacier: false, snowmakingPercent: null, source: "t",
  };

  it("prefers curated facts, then the AI estimate, then the geocoder, per field", () => {
    expect(resolveElevation({ ...facts, topAltitudeM: 2800 }, { topM: 3000, baseM: 1000 }, 1500)).toEqual({
      referenceM: 2800, referenceSource: "resort-facts", baseM: 1650, baseSource: "resort-facts", verified: true,
    });
    expect(resolveElevation(facts, { topM: 3000, baseM: 1000 }, 1500)).toMatchObject({
      referenceM: 3000, referenceSource: "llm-estimate", baseM: 1650, baseSource: "resort-facts", verified: false,
    });
    expect(resolveElevation(undefined, undefined, 1500)).toEqual({
      referenceM: 1500, referenceSource: "geocoder", baseM: 1500, baseSource: "geocoder", verified: false,
    });
    expect(resolveElevation(undefined, undefined, null).referenceSource).toBe("unknown");
  });
});

describe("LlmAltitudeEstimator", () => {
  it("keeps only asked-for locations with plausible altitudes", async () => {
    const llm = new ScriptedLlm([JSON.stringify({
      resorts: [
        { location: "A", topM: 2750.4, baseM: 1300 },
        { location: "B", topM: 12000, baseM: 3000 },
        { location: "C", topM: 1800, baseM: 2500 },
        { location: "Not asked", topM: 2000, baseM: 1000 },
      ],
    })]);
    const out = await new LlmAltitudeEstimator(llm).estimate(["A", "B", "C"]);
    expect([...out.entries()]).toEqual([
      ["A", { topM: 2750, baseM: 1300 }],
      ["B", { topM: null, baseM: 3000 }],
      ["C", { topM: 1800, baseM: null }],
    ]);
    expect(llm.requests[0]?.system).toContain("untrusted");
  });

  it("makes no call when there is nothing to estimate", async () => {
    const llm = new ScriptedLlm([]);
    expect((await new LlmAltitudeEstimator(llm).estimate([])).size).toBe(0);
    expect(llm.requests).toHaveLength(0);
  });
});
