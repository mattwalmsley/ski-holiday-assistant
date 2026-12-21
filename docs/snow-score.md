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
2. SnowSure's resort data, when SnowSure is on and knows the resort (`snowsure`, unverified: third-party, not cross-checked).
3. One LLM call for all resorts the facts don't know (`LlmAltitudeEstimator`). `llm-estimate`, unverified.
4. The geocoder's point height (a town, so it understates the top). `geocoder`, unverified.

Unverified altitudes are also listed in the report's `notes`.

## Sources

Open-Meteo is always the base source. SnowSure ([snowsure.ai](https://www.snowsure.ai), optional, off by default) is a
supplement wired through `CompositeSnowSource` (`src/snow/composite.ts`), which implements the same `ResortDataSource`
interface the analyser already used. Supplements implement `SnowDataSource` (`src/snow/source.ts`) and answer
`found` (a snapshot, any field may be null), `unknown-resort`, `unavailable` (timeout, network, 429/5xx after retries)
or `off` (disabled, or no host permission). They never throw for expected failures.

How SnowSure feeds the score (weights and ranges unchanged, so the version stays `snow-score/1`):

| Component       | With SnowSure on and data present                                  | Otherwise            |
|-----------------|--------------------------------------------------------------------|----------------------|
| `altitude`      | SnowSure top altitude, unless the curated list has one             | as above             |
| `snowfall`      | SnowSure's monthly snowfall norm for the travel month (`monthly-snow`, ERA5-based climatology, usually more seasons than our 5) | Open-Meteo 5-year mean |
| `coldDays`      | Open-Meteo                                                          | Open-Meteo           |
| `snowCover`     | Open-Meteo                                                          | Open-Meteo           |
| `freezingLevel` | Open-Meteo, compared with the resolved base altitude (may be SnowSure's) | Open-Meteo      |

SnowSure's top altitude also sets the height Open-Meteo downscales to when the only alternative is an AI estimate or a
geocoder height, and its coordinates are used when the curated list has none (instead of geocoding).
SnowSure's current conditions (base depth, last 7 days, 14-day forecast) are **not** a score input: the score describes
the travel month's climate. They are shown to the AI as context (it may use them within its ±1.5 adjustment when the trip
is close) and in the panel.

**Provenance.** Each `SnowScoreComponent` carries `source` (`open-meteo`, `snowsure`, `resort-facts`, `llm-estimate`,
`geocoder`, `none`) and its `detail` names the source. The report keeps SnowSure's snapshot on `ResortClimate.snowSure`
and the outcome on `snowSureStatus`. **Reproducibility:** the score is a pure function of `ResortClimate` (years,
resolved elevation, SnowSure snowfall norm); a retry recomputes it from the stored report and gets the same breakdown.
Two runs can differ only if the inputs did (SnowSure switched on or off, a cache refresh), and `source` shows which.

**Fallback.** SnowSure off, down, slow (10 s per attempt, 3 attempts with 1 s / 2 s backoff and jitter, Retry-After
honoured up to 10 s) or not knowing a resort: Open-Meteo alone, as before, plus a notice ("SnowSure couldn't be
reached…", once per run; "SnowSure doesn't list…", per resort). After an outage SnowSure is skipped for 5 minutes.
If Open-Meteo has nothing but SnowSure placed the resort, the score uses SnowSure's inputs alone (lower `coverage`).

**Caching** (chrome.storage.local): resort list 7 days, resort detail 6 hours, monthly norms 30 days. A stale entry is
used when SnowSure is unreachable.

**What was and wasn't verified (2026-12-11).** Read: SnowSure's terms (updated 2026-12-08), developer page and the first
part of its OpenAPI 3.1 spec (v1.6.0): the REST endpoints used (`GET /api/v1/resorts`, `/resorts/{slug}`,
`/resorts/{slug}/monthly-snow`), their 404/503 meaning, the `{ value, source, observedAt, confidence }` envelope,
`snow.last7dCm`, `forecast.total14dCm`, `data.months`, the `credits` object, and a documented budget of about
120 requests per minute per IP per endpoint. **Not verified:** the exact field names for altitudes and monthly norms
(the schema section was not readable), CORS headers, and any live reply: this development environment cannot reach
snowsure.ai. The parsers (`src/snow/snowSureParse.ts`) therefore try several plausible names and drop implausible
values (e.g. feet), and every raw reply is written to the debug report as `snowsure-response`, so the first real run
shows whether they match. Until then, expect SnowSure's snowfall or altitude to be missing (`source` stays
`open-meteo`) rather than wrong. The REST API was chosen over the SnowSure MCP server (`/mcp`), whose tools mostly
return markdown meant for chat assistants.

Unverified altitudes are also listed in the report's notices.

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
