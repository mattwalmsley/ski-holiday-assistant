# Snow score (snow-score/1)

The snow score is computed in two steps so that the number is reproducible and explainable:

1. **Deterministic base score** (`src/score/snowScore.ts`, `DeterministicSnowScoreCalculator`).
   A pure function of the resort's altitudes and the last years of weather for the travel month.
   Same inputs always give the same score. No clock, no network, no LLM.
2. **Bounded AI adjustment.** The LLM sees the base score and its inputs and may move it by at most
   ±`MAX_SNOW_ADJUSTMENT` (1.5) points for things the data cannot see (aspect, glacier, snowmaking,
   microclimate). It must give a reason. Only when a resort has no data at all does the AI's own score
   stand, flagged `method: "llm-only"`.

## Inputs

| Component       | Input                                                            | 0 at   | 1 at   | Weight |
|-----------------|------------------------------------------------------------------|--------|--------|--------|
| `altitude`      | Top-station altitude (m)                                         | 1200   | 3200   | 0.25   |
| `coldDays`      | % of days with mean temperature below 0 °C at the top            | 20     | 90     | 0.20   |
| `snowfall`      | Mean snowfall in the month (cm)                                  | 20     | 150    | 0.20   |
| `snowCover`     | % of days with modelled snow depth ≥ 30 cm                       | 30     | 100    | 0.20   |
| `freezingLevel` | Resort base minus mean freezing level (m, positive = base below) | -800   | +400   | 0.15   |

Each input is mapped linearly onto 0..1 and clamped. Score = `1 + 9 × Σ(weight × normalised) / Σ(weights with data)`,
rounded to one decimal. Missing inputs are skipped and the remaining weights renormalised; `coverage` tells you
how much weight had data. Any change to weights or ranges must bump `SNOW_SCORE_VERSION`.

## Data

Open-Meteo historical archive (ERA5, ~10–25 km cells), one request per year for the travel month only,
over the last 5 complete years. Temperatures and snowfall are downscaled to the reference elevation via the
`elevation` parameter. The freezing level is a proxy: `reference elevation + mean temperature / 0.0065 °C per m`
(standard lapse rate). Snow depth is the hourly ERA5 `snow_depth` series (the day's maximum); it is not
downscaled and tends to understate deep high-altitude snowpack.

## Altitudes and trust

Reference (top) and base altitude are resolved per field in this order (`resolveElevation`):

1. Curated `ResortFactsProvider` (`src/shared/resortFacts.ts`): `topAltitudeM`; base = `baseAltitudeM`, else `villageAltitudeM`. `verified: true`.
2. One LLM call for all resorts the facts don't know (`LlmAltitudeEstimator`). `llm-estimate`, unverified.
3. The geocoder's point height (a town, so it understates the top). `geocoder`, unverified.

Unverified altitudes are also listed in the report's `notes`.

## Output shape (stable; rendered by the side panel)

`ListingVerdict.snowScore` is the final score (1–10, one decimal). `ListingVerdict.snow` is a `SnowAssessment`:

```ts
{
  method: "deterministic+llm" | "llm-only",
  baseScore: number | null,        // deterministic score, null for llm-only
  adjustment: number,              // AI's adjustment after clamping, 0 if none
  maxAdjustment: number,           // 1.5
  finalScore: number,              // == snowScore
  adjustmentReason: string,
  breakdown: {                     // null for llm-only
    version: "snow-score/1",
    score: number | null,
    coverage: number,              // 0..1
    yearsUsed: number,
    summary: string,               // "Base score 7.7/10, helped by …; held back by …."
    elevation: { referenceM, referenceSource, baseM, baseSource, verified },
    components: [{ id, label, value, unit, weight, normalised, points, detail }],
  },
}
```

`points` is each component's share of the score above the floor of 1, so a bar chart of `points` adds up to
`score - 1` (within rounding). `detail` is a ready-to-show sentence. Each `ResortClimate` in the report also
carries the resolved `elevation` and the new per-year fields `days`, `daysWithSnowDepth` and `meanFreezingLevelM`.
