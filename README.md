<p align="center"><img src="docs/store/promo-marquee-1400x560.png" alt="Ski Holiday Assistant: know the snow before you book. A deal card rated 8/10 for snow reliability above snowy mountains." width="760" /></p>

A Chrome side-panel extension for ski-holiday booking sites. Open a results page, press **Analyse**, and get each
deal rated for snow-sureness, value, altitude, slope access and what's included, for your travel month. It works
on any booking site: an AI of your choice (your own API key) learns each site's layout once, then extraction runs
locally. Snow reliability is grounded in years of historical weather (Open-Meteo, no key needed), not the model's memory.

<table>
  <tr>
    <td width="33%"><a href="docs/store/screenshot-1-compare-deals.png"><img src="docs/store/screenshot-1-compare-deals.png" alt="Side panel comparing two deals: 1 to 5 mountain ratings for snow-sureness, value, altitude, slope access and what's included, with a ski pass not-included badge and an AI pass-price estimate." /></a></td>
    <td width="33%"><a href="docs/store/screenshot-2-map.png"><img src="docs/store/screenshot-2-map.png" alt="Side panel map of the Alps showing the resorts on the page as pins, with nearby cities and airports." /></a></td>
    <td width="33%"><a href="docs/store/screenshot-3-dark.png"><img src="docs/store/screenshot-3-dark.png" alt="Side panel in dark theme showing what boosts and what holds back each deal, and pass-inclusive prices." /></a></td>
  </tr>
  <tr>
    <td align="center">Compare deals</td>
    <td align="center">Resort map</td>
    <td align="center">Dark theme</td>
  </tr>
</table>

<sub>The real side panel, shown with example listings and illustrative ratings (not real prices or a real booking site). Click an image for full size.</sub>

> **Status:** early and actively developed (v0.12). Not yet on the Chrome Web Store; install it unpacked (below).

## What it does
- **Your language:** English (UK, US, Canada), French (France, Canada), Spanish, German (Germany, Switzerland, Austria), Italian and Catalan. Defaults to the browser language; change it in Settings. The AI is asked to answer in the chosen language, and numbers, units and month names follow it. Translations are machine-drafted and await native-speaker review.
- **Your priorities:** switch on extra ratings (après-ski, family, food, bars, luxury, beginners, off-piste, snowboard, spa, quiet, cross-country, off-slope) and add a note about what matters to you; the AI rates only those, and marks ratings it is guessing. Quick access in the side panel, full control in Settings.
- **Pinned deals:** pin up to 10 listings (from a card or the Top 5) to keep them across browser restarts, each with a snapshot of its name, resort, price, dates, ratings, photo link and the date saved, plus a link to the deal's own page (or, when the card had no link, back to the results page scrolled to that deal) and a green pin on the map. At the limit it tells you instead of dropping an older pin. Saved in this browser's local extension storage only; never synced and never sent to the AI.
- **Notices:** minor problems (no weather for a resort, an unconfirmed location, a batch the AI provider was too busy to rate) sit in one collapsed, dismissable section, with a one-click retry for just the missing listings.
- **Resort facts:** locations and altitudes come from a curated dataset of 190 resorts first (from the resort-facts PR), and only then from a geocoder that is filtered by country, mountain region and altitude; places it cannot confirm are shown hollow and get no weather data.
- **Compare at a glance:** colour-coded 1–5 mountain ratings per category (filled in halves, with the number beside them so colour is never the only signal) with a weighted overall rating (you choose the weights in Settings); the AI's explanation sits behind a toggle.
- **Top 5 deals this session:** the best deals you've analysed across sites, kept in memory only. Top 5, pinned deals, the comparison, the map and the exports all use the results cards' overall score (one decimal, your current priorities) and the same order, so a deal scores and ranks the same everywhere. Each opens the deal's own page.
- **Ski pass included?** Every deal says whether the lift pass is in the price: the listing's own text first, then the site's standard terms, then the AI's judgement (labelled as such). When it isn't included, the AI estimates the pass price, always marked as an estimate, and shows a pass-inclusive total so cheap deals compare fairly.
- **Deal links:** every card, Top 5 entry and pinned deal links to the deal's own page on the booking site.
- **Read deal pages (optional, off by default):** when you press Analyse, read up to 5 linked deal pages on the same site so the AI ranks with the full board, ski-pass, lift-distance and inclusions details. No extra permission; see [PRIVACY.md](PRIVACY.md).
- **Guest reviews:** the site's own guest score (e.g. Sunweb "7/10", Crystal Ski's TripAdvisor 4.0 with 184 reviews, or a TripAdvisor widget on a deal page; TripAdvisor itself is never contacted) is read without AI and becomes a "Guest reviews" rating (Low weight by default; few reviews count for less). With "Read deal pages" on, the reviews on each deal page (and one same-site "all reviews" page) are summarised by your AI: pros, cons, recurring themes, recent reviews weighted more. See [docs/reviews.md](docs/reviews.md).
- **Map:** the resorts on the page, on an offline map with cities and airports. No tile server needed; optional detailed tiles from your own provider.
- **Listing photos, light/dark/system theme, auto-analyse next page** (opt-in; pauses itself when you leave the site, with a per-session cap).
- **Bring your own AI:** Claude, ChatGPT, Gemini, DeepSeek or any OpenAI-compatible endpoint (e.g. Ollama). Model dropdowns load from each provider, with live prices where known; "Default" picks the cheapest priced model. **Settings > Test model** sends one small request to check your key and model before you analyse, and a Thinking setting lets you keep reasoning models cheap. A per-session cap (60 AI requests by default) and a usage meter in the panel keep costs visible.

## Supported sites
Layouts are learned, not hard-coded, so other sites often work. Tested with real pages from:

| Site | Status |
|---|---|
| Sunweb (sunweb.co.uk) | Working (verified in a real browser) |
| Crystal Ski (crystalski.co.uk) | Price parsing fixed in 0.2.8; fixture-tested, awaiting a live re-check |
| Igluski (igluski.com) | Layout learned; analysis retry fix in 0.2.9 awaiting a live re-check |

## Install (unpacked)
1. `npm install && npm run check` (needs Node.js 20+; builds into `dist/`), or download and unzip
   `ski-holiday-assistant-<version>-unpacked.zip` from the
   [Releases](https://github.com/mattwalmsley/ski-holiday-assistant/releases) page if one is available.
   Building releases and the dev loop (`npm run watch`) are in [RELEASING.md](RELEASING.md).
2. Chrome → `chrome://extensions` → enable **Developer mode** → **Load unpacked** → pick the `dist/` folder.
   To update, press **Reload** on the extension card (don't remove it, or local settings are wiped).
3. Open **Settings** (⚙ in the panel), choose a provider, paste your API key.
4. Go to a results page, click the toolbar icon to open the side panel, press **Analyse**.

## Privacy
Full policy: [PRIVACY.md](PRIVACY.md).
- Page content (the layout sample and listing text) is sent to **your chosen AI provider** only when you press Analyse
  (or when you have turned on auto-analyse for the page you analysed). Resort names go to Open-Meteo for weather.
- **SnowSure (optional, off by default).** If you switch it on in Settings > Snow data, the extension fetches SnowSure's
  public resort list and then, for each resort on the page it can match, that resort's data by SnowSure's own id.
  No listing text, prices, page content or keys are sent; SnowSure sees your IP address, as with any request.
  Chrome asks for access to `www.snowsure.ai` when you switch it on. Replies are cached locally.
- Pinned deals are stored locally in the extension (up to 10 snapshots), never synced and never sent to the AI.
- Your API key is stored on your device in Chrome extension storage. An optional, off-by-default backup puts settings
  in your Chrome account's sync storage.
- There is no developer server, no analytics and no tracking. Avoid analysing logged-in or checkout pages.
- Debug reports contain the page HTML sent to the AI; review before sharing.
- Full draft policy: [docs/chrome-store.md](docs/chrome-store.md#3-privacy-policy-draft).

## How it works
1. **Discovery (AI, once per site/page type):** `CardFinder` locates the repeated priced blocks, `DomReducer` shrinks a few to ~10k chars each, the AI returns an *extraction schema* (CSS selectors + optional regexes). `SchemaValidator` accepts only selectors/regexes (never code) and the schema is test-run on the live page; failures are fed back for one retry.
2. **Extraction (no AI):** the cached schema is applied locally. If it stops working the site is re-learned.
3. **Analysis (AI):** listings plus Open-Meteo history for the travel month produce structured verdicts, in batches of five.
   The snow score is deterministic ([docs/snow-score.md](docs/snow-score.md)); the AI may only nudge it by up to 1.5 points.
   With SnowSure on, its monthly snowfall averages and resort altitudes feed the same score, each input shows its source,
   and its current snow report is shown as context. If SnowSure is down or doesn't know a resort, Open-Meteo is used alone.

## Development
    npm install
    npm run check      # typecheck + vitest + build -> dist/

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to report a site that doesn't work and how to send a fix, and
[CLAUDE.md](CLAUDE.md) for the architecture, directory map and coding rules (it doubles as the brief for AI coding agents).
Brand guide (logo, palette, type): [docs/brand/BRANDING.md](docs/brand/BRANDING.md). Security issues: [SECURITY.md](SECURITY.md).

## Known limits
- Open-Meteo is ERA5 reanalysis (~10–25 km): it under-represents high-altitude snowfall; the UI says so. Snow figures are historical estimates, not a forecast.
- SnowSure support was built against SnowSure's published API description, without live calls (see
  [docs/snow-score.md](docs/snow-score.md#sources)). SnowSure's terms allow personal, non-commercial use with the
  "Data by SnowSure.com" credit, which the panel shows.
- Pages that load more results without changing the URL aren't picked up by auto-analyse.
- Many real-browser behaviours (side panel layout, map, auto-analyse) are covered by unit tests with fakes, not end-to-end tests.

## Third-party assets
- Icons: Material Design icons (Apache-2.0), paths bundled in `src/ui/icons.ts`.
- Map: Leaflet (BSD-2-Clause); country outlines from Natural Earth (public domain) via `world-atlas` (ISC) and `topojson-client` (ISC), shipped as `countries-50m.json`; cities and airports from Natural Earth too (`assets/places.json`, built by `scripts/build-places.py`). Map tiles are opt-in and come from your own provider.
- Resort facts (`src/resorts/resorts.json`): ski-area altitude ranges as published by skiresort.info, some coordinates checked against anmsm.fr, the rest hand-curated; facts only, each entry names its source.
- Snow data: Open-Meteo (CC BY 4.0). Optional SnowSure data: "Data by SnowSure.com" (https://snowsure.com), under SnowSure's terms.
- Brand artwork (logo, icons, promo tiles) from the project brand kit. Its wordmark and promo text were set in Outfit and Inter (SIL OFL); they are outlined in the artwork and no font is bundled in the extension.

## Disclaimer
Independent project, not affiliated with or endorsed by any booking site or AI provider named here. Snow figures are
historical estimates, not a forecast, and AI output can be wrong: check the resort's own snow reports before booking.

## License
[MIT](LICENSE). Third-party components keep their own licences, listed above.
