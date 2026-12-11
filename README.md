# Ski Holiday Assistant (Chrome extension, MV3)

Side-panel assistant for ski-holiday booking sites. Site-agnostic: an LLM of your choice
(Claude, ChatGPT, Gemini, or any OpenAI-compatible endpoint) learns each site's layout once,
then everything else runs locally. Snow-reliability is grounded in real historical weather
(Open-Meteo, free, no key) rather than the model's memory.

## Install (personal use)
1. Unzip `ski-holiday-assistant-extension.zip`.
2. Chrome -> `chrome://extensions` -> enable **Developer mode** -> **Load unpacked** -> pick the folder.
3. Open the extension's **Settings**, pick a provider, paste your API key (stored locally only).
4. Go to a results page, click the toolbar icon (opens the side panel), press **Analyse this page**.

## How it works
1. **Discovery (LLM, once per site/page type)** – `CardFinder` locates the repeated priced blocks,
   `DomReducer` shrinks the first two to ~1-2k chars, the LLM returns a JSON *extraction schema*
   (CSS selectors + optional regexes). `SchemaValidator` accepts only selectors/regexes (never code),
   and the schema is test-run on the live page; on failure the error is fed back for one retry.
2. **Extraction (no LLM)** – cached schema is applied locally. If it stops working the site is re-learned.
3. **Analysis (LLM)** – listings + Open-Meteo history for the travel month -> structured verdicts.

## Dev
    npm install
    npm run check      # typecheck + vitest + build  -> dist/

Source map: `src/llm` provider adapters · `src/dom` reducer + card finder · `src/schema` validate/extract/discover/cache ·
`src/climate` Open-Meteo · `src/analysis` analyser · `src/background` orchestration · `src/sidepanel`, `src/options` UI.

## Known limits
- Not yet exercised inside a real Chrome with the extension loaded (side panel, activeTab injection): click the toolbar
  icon on the booking tab first, or injection is refused.
- Open-Meteo is ERA5 reanalysis (~10-25 km): it under-represents high-altitude snowfall; the UI says so.
- Default model names (gpt-4o-mini, gemini-2.0-flash, claude-sonnet-5-5) are editable in Settings.
- Page content is sent to your chosen LLM only when you click Analyse; avoid logged-in/checkout pages.

## Third-party assets
- Icons: Material Design icons (Apache-2.0), paths bundled in `src/ui/icons.ts`.
- Map: Leaflet (BSD-2-Clause); country outlines from Natural Earth (public domain) via `world-atlas` (ISC) and `topojson-client` (ISC), shipped as `countries-50m.json`; cities and airports from Natural Earth too (`assets/places.json`, built by `scripts/build-places.py`). Map tiles are opt-in (Settings) and come from your own provider.
