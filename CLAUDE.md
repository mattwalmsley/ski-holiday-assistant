# Ski Holiday Assistant: notes for AI coding agents

This file briefs Claude Code (and other coding agents) working in this repository. Humans should start with
[README.md](README.md) and [CONTRIBUTING.md](CONTRIBUTING.md); the rules below apply to everyone.

## What this is

A Chrome Manifest V3 side-panel extension that rates ski-holiday deals on booking-site results pages.
The user's own LLM (API key stored locally) learns a site's listing layout once and returns an *extraction schema*
(CSS selectors plus optional regexes, never code). Extraction then runs locally with no AI. Analysis combines the
extracted listings with Open-Meteo historical weather. Stack: TypeScript (strict), esbuild, vitest with jsdom.

## Commands

    npm install
    npm run check      # tsc --noEmit + vitest run + esbuild -> dist/   (must pass before every commit/PR)
    npm run test       # tests only; `npx vitest run test/schema.test.ts` for one file
    npm run watch      # rebuild dist/ on save (then Reload the extension card)
    npm run package    # check + release/ski-holiday-assistant-<version>.zip (store, no `key`) and -unpacked.zip

Load `dist/` at `chrome://extensions` -> Developer mode -> Load unpacked. To pick up a rebuild press **Reload**
on the extension card; removing the extension wipes its local settings (including the API key).

## Directory map

| Path | What lives there |
|---|---|
| `src/background/` | Service worker. `service.ts` orchestrates, `tabGateway.ts` talks to the page. **No DOM here.** |
| `src/content/content.ts` | Content script, injected on demand. Runs CardFinder, DomReducer and SchemaExtractor on the page. |
| `src/dom/` | `cardFinder` (repeated priced blocks), `reducer` (shrinks cards for the prompt), `pageSampler`. |
| `src/schema/` | `validator` (syntax only, DOM-free), `extractor` (selector checks + per-field diagnostics), `discovery` (LLM loop with feedback), `cache` / `chromeStore`. |
| `src/llm/` | Provider adapters behind `LlmProvider` (OpenAI-compatible, Gemini, Anthropic, DeepSeek) with retry/backoff, thinking limits and specific reply errors (`LlmReplyError`: truncated / blocked / empty); `json.ts` = one repair retry; `models/` lists models per provider (nothing hard-coded), `models/prices.ts` = live prices from OpenRouter's public list, "Default" = cheapest priced model (`defaultModel.ts`); `thinking.ts` = thinking levels from the model list; `modelTest.ts` backs Settings > Test model. |
| `src/shared/resortFacts.ts`, `src/resorts/` | Stable `ResortFactsProvider` contract; curated `resorts.json` (ski-area altitude range, village altitude, coordinates) and the tolerant-matching `CuratedResortFactsProvider` (unknown resort -> `undefined`). |
| `src/analysis/`, `src/climate/`, `src/compare/` | Analyser, Open-Meteo client, ratings and value scoring. |
| `src/snow/` | Optional SnowSure source (REST, cached, retried, off by default) and `CompositeSnowSource`, which keeps Open-Meteo as the base. See `docs/snow-score.md#sources`. |
| `src/pass/` | Ski pass included? (`liftPass.ts`): page text beats the site's standard terms (`SITE_RULES`) beats the AI's judgement; AI pass-price estimate only when not included, always labelled as an estimate. |
| `src/auto/`, `src/deals/`, `src/map/` | Opt-in auto-analyse, session top deals, offline resort map. |
| `src/reviews/` | Guest reviews: `guestRating` (parse, shrink by count, 1-5 stars; DOM-free), `cardRating` (score on a results card), `pageReviews` (JSON-LD/microdata/reviews section on a deal page, "all reviews" link). See `docs/reviews.md`. |
| `src/score/` | Deterministic, explainable snow score (`snowScore.ts`) and altitude resolution / AI altitude estimates (`elevation.ts`); design in `docs/snow-score.md`. |
| `src/sidepanel/`, `src/options/`, `src/ui/`, `src/settings/`, `src/theme.ts` | UI, settings storage, theming. |
| `src/debug.ts` | Run log persisted to `chrome.storage.local` under `debug:lastRun`. |
| `static/` | Manifest, HTML, CSS, icons; copied into `dist/` by `build.mjs`. |
| `assets/places.json` | Bundled cities and airports (built by `scripts/build-places.py` from Natural Earth). |
| `test/`, `test/fixtures/` | vitest suites and HTML fixtures. |
| `docs/` | Brand guide, Chrome Web Store prep, store artwork. |
| `scripts/release/`, `.github/workflows/release.yml` | Packaging (`lib.mjs`, `package.mjs`) and the Chrome Web Store API v2 client (`cws.mjs`, `publish-cws.mjs`). JS with JSDoc, type-checked via `checkJs`; tests in `test/release.test.ts`. |

## Coding conventions

- Strict TypeScript. No `any`, no `@ts-ignore`; narrow `unknown` instead.
- Classes and small interfaces. Dependencies (fetch, storage, clock, LLM provider) are injected so tests use fakes;
  don't reach for `chrome.*` or `fetch` deep inside logic.
- `src/background/` runs in a service worker: never use `document`, `window` or DOM types there.
  `test/validatorNoDom.test.ts` runs the schema validator with no `document` to guard this.
- The LLM may only return data (selectors, regexes, verdict JSON). Never evaluate model output as code.
- Never log or persist API keys; tests assert this. Keep keys out of debug reports and error messages.
- Keep changes focused; don't reformat unrelated code.

## Fixing a real site (fixture + regression test)

Every fix driven by a real page needs a regression test:
1. Save the smallest HTML that reproduces the problem as `test/fixtures/<site>-real.html` (or `<site>-like.html`
   for a hand-made approximation). Keep two or three result cards, strip scripts, tracking attributes, IDs, and
   anything personal (names, emails, booking references, departure airport if it identifies someone).
2. Add a test that runs the relevant code (CardFinder / SchemaExtractor / price parsing) against the fixture and
   fails before the fix. Load it with `loadFixture()` from `test/helpers.ts`; see `test/dom.test.ts` and
   `test/diagnostics.test.ts` for patterns. `ScriptedLlm` in the same helper fakes the model.
3. Update the "Supported sites" table in the README if the status changes.

Existing fixtures: `crystalski-real.html` is reduced real markup; `sunweb-like.html` and `igluski-like.html` are approximations.

## Versioning

Bump `version` in **both** `static/manifest.json` and `package.json` (and `package-lock.json`) for any change that
alters the built extension. Docs-only changes don't need a bump.

## Releasing

See [RELEASING.md](RELEASING.md). Pushing a tag `v<manifest version>` runs `.github/workflows/release.yml`: check,
package, GitHub Release with both zips, and Chrome Web Store upload + submit when the `CWS_SERVICE_ACCOUNT_JSON`,
`CWS_PUBLISHER_ID` and `CWS_EXTENSION_ID` secrets exist (skips cleanly otherwise). A tag that differs from the manifest
version fails the run. Never commit service-account keys or zips; `release/` is git-ignored.

## Debugging

- Side panel -> **Debug report** downloads `ski-assistant-debug.json` (or **Copy**). It contains the page sample sent
  to the LLM, every prompt and reply, the schemas tried, and per-field hit counts on the live page. Read it first;
  the `discovery-test` events (`cardsMatched`, `fieldHits`) show whether the card selector or a field failed.
- **Privacy:** debug reports contain page HTML and can include personal details from the page (names, prices,
  search parameters). They never include API keys. Never commit a debug report; turn the relevant part into a
  sanitised fixture instead.
- Logs: `chrome://extensions` -> extension card -> "service worker" (background console); right-click the side
  panel -> Inspect; the page console for `content.js`.

## Manifest key

`static/manifest.json` has a fixed public `key` so the unpacked extension keeps a stable ID across reloads.
It is a public key and safe to commit. Never commit a `.pem` private key. Chrome Web Store builds must drop the
`key` field (see `docs/chrome-store.md`).

## Reliability (Phase 0 + 3)
- Real-HTML fixtures: `test/fixtures/{sunweb,igluski,crystalski}-real.html` are verbatim card HTML from users' debug
  reports (already reduced by DomReducer). `test/realPages.test.ts` runs CardFinder -> sample -> extract on each.
  `sunweb-like.html` / `igluski-like.html` are hand-made and only for older unit tests.
- `src/context/searchContext.ts` reads dates, nights, party and paging from the results URL (Sunweb:
  `DepartureDate[]`, `Duration[]` in days, `Participants[i][]` birthdates, `limit`/`offset`). Birthdates are dropped
  after counting. The URL month beats card text; a month picked in the panel beats both.
- `src/schema/priceTerms.ts` types each listing's price (per person/total, party, flights, lift pass, board, nights).
- Safety in `AnalysisService`: `PageGuard` deny-list (checkout/account URLs) + visible password/card fields;
  `MeteredLlm`/`UsageMeter` cap AI requests per browser session (default 60) and feed the panel meter; runs are
  dropped if the tab moved; automatic re-learn at most once per page load (`loadId` from the content script).
- `CardWatcher` (content script) reports lazy-loaded cards; the panel only offers "Analyse again". "Analyse next
  page" follows the URL's paging, one page per click. Nothing crawls by itself.
- Debug reports redact key-shaped strings (`clipLongStrings` in `src/debug.ts`).

## LLM calls (0.12.0)
- Thinking models count hidden thinking against the output limit (Gemini `maxOutputTokens`, Claude `max_tokens`, OpenAI
  `max_completion_tokens`). Adapters ask for low thinking and add `THINKING_HEADROOM`; a field a model refuses (400) is
  dropped once and remembered. Every reply is recorded as `llm-reply` in the debug report (finish reason, usage, text).
- Prompts put stable instructions in the system prompt and per-batch data last, so prefix caching can apply; a repair
  retry appends to the end. No provider list endpoint returns prices, so `OpenRouterPriceSource` reads
  `openrouter.ai/api/v1/models` (no key sent, cached a day) and matches ids with `normaliseModelId`. No model names,
  prices or thinking levels are hard-coded: the Thinking dropdown shows the levels the model list reports (Anthropic
  `capabilities.effort`), else the providers' generic low/medium/high; "off" sends no thinking setting.
