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
- `shared/resortFacts.ts` stable ResortFacts/ResortFactsProvider contract (consumed by scoring). `resorts/` curated resorts.json
  (ski-area range from skiresort.info, village altitude + coords) and the tolerant-matching CuratedResortFactsProvider; unknown -> undefined.
- `debug.ts` run log persisted to chrome.storage.local ("debug:lastRun").
- Conventions: strict TS, no `any`, classes + small interfaces, dependencies injected so tests use fakes.

## Debugging
- Side panel -> **Debug report** (downloads ski-assistant-debug.json) or **Copy**. Contains the page sample HTML sent to the
  LLM, every prompt/reply, the schemas tried, and per-field hit counts on the live page. No API keys. Read this first.
- Logs: chrome://extensions -> extension card -> "service worker" (background console); right-click side panel -> Inspect;
  page console for content.js. With the Claude in Chrome integration (`claude --chrome`) you can read these directly.
- Fixture: test/fixtures/sunweb-like.html is a hand-made approximation, NOT real Sunweb HTML.

## Open issue
Learning on https://sunweb.co.uk/ski/search?... fails with "The card selector matched no usable cards on the page."
Earlier the model proposed `[data-qa="product-card"]`. Unknown whether that selector matches nothing live or the
name field is wrong – the debug report's `discovery-test` events (cardsMatched, fieldHits) will say which.
Candidate causes: CardFinder picking a sub-container, sample truncated before name/price, content in shadow DOM/iframe.
