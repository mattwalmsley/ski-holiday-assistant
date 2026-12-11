# Ski Holiday Assistant – notes for Claude Code

Chrome MV3 side-panel extension. An LLM (user's own key) learns a booking site's listing layout once,
then extraction runs locally; analysis combines listings + Open-Meteo history. TypeScript, esbuild, vitest (jsdom).

## Commands
    npm install
    npm run check      # tsc + vitest + esbuild -> dist/   (run before every hand-back)
Load `dist/` via chrome://extensions -> Developer mode -> Load unpacked. The manifest has a fixed `key`,
so the extension ID (ijoejmaaiijapjbjmdplijgpjkahonlf) and chrome.storage settings survive rebuilds/reloads.

## Architecture (src/)
- `background/` service worker (NO DOM – never use `document`/`window` here). `service.ts` orchestrates, `tabGateway.ts` talks to the page.
- `content/content.ts` injected on demand; runs CardFinder, DomReducer, SchemaExtractor against the page DOM.
- `schema/` validator (syntax only, DOM-free) · extractor (real selector validity + per-field diagnostics) · discovery (LLM loop with feedback) · cache.
- `llm/` provider adapters behind `LlmProvider` (OpenAI/custom, Gemini, Anthropic, DeepSeek) with retry/backoff.
- `debug.ts` run log persisted to chrome.storage.local ("debug:lastRun").
- Conventions: strict TS, no `any`, classes + small interfaces, dependencies injected so tests use fakes.

## Debugging
- Side panel -> **Debug report** (downloads ski-assistant-debug.json) or **Copy**. Contains the page sample HTML sent to the
  LLM, every prompt/reply, the schemas tried, and per-field hit counts on the live page. No API keys. Read this first.
- Logs: chrome://extensions -> extension card -> "service worker" (background console); right-click side panel -> Inspect;
  page console for content.js. With the Claude in Chrome integration (`claude --chrome`) you can read these directly.
- Fixture: test/fixtures/sunweb-like.html is a hand-made approximation, NOT real Sunweb HTML.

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
