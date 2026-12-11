<p align="center"><img src="docs/brand/lockup-horizontal.png" alt="Ski Holiday Assistant" width="420" /></p>

<p align="center"><strong>Know the snow before you book.</strong></p>

A Chrome side-panel extension for ski-holiday booking sites. Open a results page, press **Analyse**, and get each
deal rated for snow-sureness, value, altitude, slope access and what's included, for your travel month. It works
on any booking site: an AI of your choice (your own API key) learns each site's layout once, then extraction runs
locally. Snow reliability is grounded in years of historical weather (Open-Meteo, no key needed), not the model's memory.

![Brand overview](docs/brand/brand-overview.png)

> **Status:** early and actively developed (v0.2.x). Not yet on the Chrome Web Store; install it unpacked (below).

## What it does
- **Compare at a glance:** colour-coded 1–5 snowflake ratings per category with a weighted overall rating (you choose the weights in Settings); the AI's explanation sits behind a toggle.
- **Top 5 deals this session:** the best snow-and-price combinations you've analysed across sites, kept in memory only.
- **Map:** the resorts on the page, on an offline map with cities and airports. No tile server needed; optional detailed tiles from your own provider.
- **Listing photos, light/dark/system theme, auto-analyse next page** (opt-in; pauses itself when you leave the site, with a per-session cap).
- **Bring your own AI:** Claude, ChatGPT, Gemini, DeepSeek or any OpenAI-compatible endpoint (e.g. Ollama). Model dropdowns load from each provider.

## Supported sites
Layouts are learned, not hard-coded, so other sites often work. Tested with real pages from:

| Site | Status |
|---|---|
| Sunweb (sunweb.co.uk) | Working (verified in a real browser) |
| Crystal Ski (crystalski.co.uk) | Price parsing fixed in 0.2.8; fixture-tested, awaiting a live re-check |
| Igluski (igluski.com) | Layout learned; analysis retry fix in 0.2.9 awaiting a live re-check |

## Install (unpacked)
1. `npm install && npm run check` (needs Node.js 20+; builds into `dist/`), or unzip a release zip from the
   [Releases](https://github.com/mattwalmsley/ski-holiday-assistant/releases) page if one is available.
2. Chrome → `chrome://extensions` → enable **Developer mode** → **Load unpacked** → pick the `dist/` folder.
   To update, press **Reload** on the extension card (don't remove it, or local settings are wiped).
3. Open **Settings** (⚙ in the panel), choose a provider, paste your API key.
4. Go to a results page, click the toolbar icon to open the side panel, press **Analyse**.

## Privacy
- Page content (the layout sample and listing text) is sent to **your chosen AI provider** only when you press Analyse
  (or when you have turned on auto-analyse for the page you analysed). Resort names go to Open-Meteo for weather.
- Your API key is stored on your device in Chrome extension storage. An optional, off-by-default backup puts settings
  in your Chrome account's sync storage.
- There is no developer server, no analytics and no tracking. Avoid analysing logged-in or checkout pages.
- Debug reports contain the page HTML sent to the AI; review before sharing.
- Full draft policy: [docs/chrome-store.md](docs/chrome-store.md#3-privacy-policy-draft).

## How it works
1. **Discovery (AI, once per site/page type):** `CardFinder` locates the repeated priced blocks, `DomReducer` shrinks a few to ~10k chars each, the AI returns an *extraction schema* (CSS selectors + optional regexes). `SchemaValidator` accepts only selectors/regexes (never code) and the schema is test-run on the live page; failures are fed back for one retry.
2. **Extraction (no AI):** the cached schema is applied locally. If it stops working the site is re-learned.
3. **Analysis (AI):** listings plus Open-Meteo history for the travel month produce structured verdicts, in batches of five.

## Development
    npm install
    npm run check      # typecheck + vitest + build -> dist/

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to report a site that doesn't work and how to send a fix, and
[CLAUDE.md](CLAUDE.md) for the architecture, directory map and coding rules (it doubles as the brief for AI coding agents).
Brand assets and palette: [docs/brand/BRANDING.md](docs/brand/BRANDING.md). Security issues: [SECURITY.md](SECURITY.md).

## Known limits
- Open-Meteo is ERA5 reanalysis (~10–25 km): it under-represents high-altitude snowfall; the UI says so. Snow figures are historical estimates, not a forecast.
- Pages that load more results without changing the URL aren't picked up by auto-analyse.
- Many real-browser behaviours (side panel layout, map, auto-analyse) are covered by unit tests with fakes, not end-to-end tests.

## Third-party assets
- Icons: Material Design icons (Apache-2.0), paths bundled in `src/ui/icons.ts`.
- Map: Leaflet (BSD-2-Clause); country outlines from Natural Earth (public domain) via `world-atlas` (ISC) and `topojson-client` (ISC), shipped as `countries-50m.json`; cities and airports from Natural Earth too (`assets/places.json`, built by `scripts/build-places.py`). Map tiles are opt-in and come from your own provider.
- Brand artwork (logo, icons, promo tiles) from the project brand kit. Its wordmark and promo text were set in Outfit and Inter (SIL OFL); they are outlined in the artwork and no font is bundled in the extension.

## Disclaimer
Independent project, not affiliated with or endorsed by any booking site or AI provider named here. Snow figures are
historical estimates, not a forecast, and AI output can be wrong: check the resort's own snow reports before booking.

## License
[MIT](LICENSE). Third-party components keep their own licences, listed above.
