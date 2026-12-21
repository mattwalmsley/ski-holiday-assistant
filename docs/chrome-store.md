# Chrome Web Store checklist

Preparation notes for publishing to the Chrome Web Store. Nothing has been submitted yet. Items marked **Maintainer** need
the publisher personally (developer account, legal text, real screenshots).

## 1. Assets

| Asset | Size | Status |
|---|---|---|
| Extension icons | 16/32/48/128 | In the extension (`static/icons/`, wired in the manifest) |
| Store icon | 128x128 | Done: [`docs/store/store-icon-128.png`](store/store-icon-128.png) |
| Small promo tile | 440x280 | Done (optional): [`docs/store/promo-small-440x280.png`](store/promo-small-440x280.png) |
| Marquee promo tile | 1400x560 | Done (optional): [`docs/store/promo-marquee-1400x560.png`](store/promo-marquee-1400x560.png) |
| Screenshots | 1280x800 (or 640x400), 1–5 | **Maintainer: still needed (required).** Real side panel on a real results page, few overlaid words, no mock-ups. Suggested: (1) compare cards on Sunweb, (2) rating weights in Settings, (3) map with cities and airports, (4) Top 5 deals, (5) dark theme. Crop any personal details. |

The marquee tile shows an illustrative card ("Example resort · March"). It is promotional artwork, so don't use it as a screenshot, and make sure the listing text doesn't claim figures it implies.

## 2. Listing text (draft)
- **Name:** Ski Holiday Assistant
- **Summary (limit 132):** Analyse ski holiday deals on any booking site: snow history, value and red flags in a side panel, using your own AI key.
- **Category:** Productivity (or Travel, if offered; pick one)
- **Description:**

> Know the snow before you book.
>
> Open a ski-holiday results page, click Analyse, and compare every deal at a glance: colour-coded mountain ratings for snow-sureness, value, altitude, slope access and what's included, weighted by what matters to you. Snow-sureness is grounded in years of historical weather for your travel month, with the AI's reasoning and red flags a tap away.
>
> • Works on any booking site: the extension learns each site's layout once, then reads pages locally.
> • Top 5 deals this session, across different sites.
> • A map of the resorts on the page, with cities and airports.
> • Light, dark or system theme.
> • Optional auto-analyse for the next page of the same search; it pauses by itself when you leave the site.
> • Bring your own AI key: works with Claude, ChatGPT, Gemini, DeepSeek or any OpenAI-compatible endpoint such as Ollama.
>
> Privacy: page content is sent to the AI provider you choose only when you click Analyse (or when you've switched on auto-analyse). Resort names go to Open-Meteo for weather, and, only if you switch on SnowSure, resort ids go to SnowSure. No account, no analytics, no tracking.
>
> Snow figures are historical estimates, not a forecast. AI output can be wrong; check the resort's own snow reports. This extension is independent and not affiliated with any booking site or AI provider named above.

Keep third-party names (Claude, ChatGPT, Gemini, DeepSeek) to factual compatibility statements; don't use their logos.

## 2b. Localised listing

The extension ships `_locales/` for 11 locales (see README). The store dashboard takes a separate listing per language, so paste the translated `extDescription` (short description, at most 132 characters; a test enforces this) from `static/_locales/<locale>/messages.json`, and translate the long description above. Chrome Web Store language codes are `en-GB`, `en-US`, `en-CA`, `fr`, `fr-CA`, `es`, `de`, `de-CH`, `de-AT`, `it`, `ca`. **All translations are machine-drafted and need native-speaker review before release**, particularly the regional variants (fr_CA, de_CH, de_AT) and ski terms (lift pass / forfait / Skipass / skipass / forfet). Screenshots should be re-taken per language if you want them localised.

## 3. Privacy policy (draft)

**Maintainer:** publish this on a public URL (e.g. GitHub Pages or a page in the public repo) and paste the URL in the developer dashboard. Put a real contact email in; have it reviewed if you want legal comfort.

> **Ski Holiday Assistant – Privacy Policy** (last updated: DATE)
>
> **What the extension does with data.** Ski Holiday Assistant analyses ski-holiday listings on the page you are viewing.
>
> **Data sent to third parties, only on your action.**
> - *Your chosen AI provider* (Anthropic, OpenAI, Google, DeepSeek, or an endpoint you configure): when you click Analyse or Re-learn (or have enabled auto-analyse for a page you already analysed), the extension sends a reduced sample of the page's listing markup and the extracted listing details (names, locations, dates, prices, board type) together with your API key, which is used as that provider's credential. The provider's own privacy policy applies to that data. The extension does not send cookies, form contents or anything outside the listing area.
> - *Open-Meteo* (open-meteo.com): resort/place names (geocoding) and coordinates (historical weather) to fetch snow and temperature history. No key or identifier is sent.
> - *SnowSure* (snowsure.ai), **only if you switch it on** in Settings > Snow data: a request for SnowSure's public resort list, then, for each resort on the analysed page that matches that list, requests for that resort's data using SnowSure's own resort id. No listing text, prices, page content, key or identifier is sent; as with any web request, SnowSure receives your IP address. Replies are cached on your device. SnowSure's terms and privacy policy (snowsure.ai/terms, snowsure.ai/privacy) apply.
> - *Map tiles (only if you configure a tile URL)*: tile requests go to the provider you entered.
> - *The booking site's image servers*: listing photos are loaded directly from the site you are viewing, without sending a Referer.
>
> **Data stored on your device.** Your settings and API key (Chrome extension storage, local), learned page layouts, the latest debug log, preferences, and, in memory only for the browser session, your top deals and the auto-analyse counter. Deals you pin (up to 10: name, resort, price, dates, ratings, photo link, page link and date saved) are kept in Chrome extension local storage on your device until you unpin them or remove the extension; they are never synced, never sent to the AI provider or to us. If you turn on "Back up settings to my Chrome account", your settings including the API key are stored in Chrome sync storage, controlled by your Google account.
>
> **What we collect.** Nothing. The developer operates no server, receives no data, uses no analytics or advertising and sells no data.
>
> **Your choices.** You can delete everything by removing the extension, clear a site's learned layout with Re-learn, and turn off sync backup and auto-analyse at any time. Avoid analysing logged-in or checkout pages.
>
> **Contact.** EMAIL

## 4. Permission justifications

Paste into the "Privacy practices" tab. Be ready for a reviewer to ask about `tabs` and broad optional hosts.

| Permission | Why |
|---|---|
| `sidePanel` | The whole UI is a side panel opened from the toolbar icon. |
| `activeTab` | Lets the extension act on the page the user is looking at when they click it. |
| `scripting` | Injects the content script into the booking page on demand (user click) to read listings. Nothing is injected automatically. |
| `storage` | Saves settings, the learned layout per site, preferences, and (session storage) top deals. |
| `tabs` | Reads the URL of the active tab and watches the analysed tab's URL for the opt-in auto-analyse feature (so it can pause when you leave the site), and checks the tab hasn't changed before showing results. **Open item, see below.** |
| Host permissions: Open-Meteo (geocoding + archive) | Fetch historical snow/temperature data for the resorts. |
| Host permissions: api.openai.com, generativelanguage.googleapis.com, api.anthropic.com, api.deepseek.com | Send the analysis request to the AI provider the user chose, and list its models. |
| Optional host permissions `https://*/*` | Requested one site at a time, from a user click, for the booking site being analysed; never granted up front. Needed because the sites are not known in advance ("works on any booking site"). |
| Optional host permission `https://www.snowsure.ai/*` | Requested from the user's click only when they switch on the optional SnowSure snow-data source in Settings (off by default), and removed when they switch it off. Used to read SnowSure's public resort list and per-resort snow data (read-only GET requests, no credentials). Listed explicitly although `https://*/*` would cover it, so the purpose is clear. |
| Optional host permission `http://localhost/*` | Lets the user point the extension at a local model server such as Ollama. Requested only if configured. |

No remote code: all scripts, Leaflet, and map data are bundled in the package; the default MV3 CSP applies and there is no `eval`.

**Open items to decide before submitting (suggested, not done):**
1. **Drop `tabs`?** It triggers the "Read your browsing history" warning. `activeTab` is granted when the toolbar icon is clicked and per-site host access covers the analysed site, so it may be replaceable. Needs testing in a real browser (active-tab URL on panel open; `tabs.onUpdated` for the analysed tab; `tabs.get`), so it has not been removed yet.
2. **Make the four AI provider hosts optional** and request only the chosen provider when saving Settings. Fewer install-time warnings ("Read and change data on api.openai.com…"). Also needs a real-browser test.

## 4b. Data usage disclosures (dashboard form)
Likely answers; confirm against the final build:
- Handles: *Website content* (listing text and markup, sent to the user's AI provider on request) and *Authentication information* (the user's own API key, stored locally). Not collected by the developer.
- Certify: not sold to third parties, not used for unrelated purposes, not used for creditworthiness/lending.

## 5. Manifest key and extension ID
- `static/manifest.json` carries a fixed `key`, which pins the **unpacked** extension ID (`ijoejmaaiijapjbjmdplijgpjkahonlf`) so settings survive reloads.
- The Web Store assigns its **own** ID and replaces the key. `npm run package` builds the store zip **without** the `key` field (removed from the packaged manifest only), so expect the store install to have a different ID. Automated uploads: see [RELEASING.md](../RELEASING.md). Uploading a zip that still has the `key` (the `-unpacked.zip`, a zip of `dist/`, or zips made before 0.6.2) fails with *"key field is not allowed in manifest"*.
- Consequence: settings and the API key stored by the unpacked version are **not** carried over to the store version. The optional "back up to my Chrome account" setting is the migration path; tell testers.
- The `key` is a public key and safe in a public repo; it only pins the dev build's ID. Never commit a `.pem` private key (`.gitignore` blocks `*.pem`).

## 6. What the maintainer must do before submitting
1. Register a Chrome Web Store developer account (one-time registration fee, currently US$5; check the dashboard) and verify the account.
2. Take and upload the screenshots (section 1).
3. Publish the privacy policy at a public URL with a real contact email; enter the URL and a support email/site in the listing.
4. Fill the "Privacy practices" tab: single-purpose statement (*"Analyse ski-holiday listings on the page the user is viewing and rate them for snow reliability and value"*), the permission justifications above, the data-usage disclosures, and the remote-code answer (**no remote code**).
5. Reviewer test instructions: the extension needs an AI API key, so give the reviewer a way to test (a temporary, low-limit key you revoke afterwards, or a note on how to use a local Ollama endpoint). Never paste a real key into the listing.
6. Decide visibility: start with **Unlisted** or a trusted-testers group to try the store-installed build and the new extension ID before going public.
7. Review the brand assets licensing (below) and the description claims.
8. Submit for review yourself. Typical review takes from hours to a few days; broad optional host permissions and `tabs` may add scrutiny.

## 7. Licensing and brand notes
- Logo, icons and promo art come from the project brand kit (source scripts in the kit generate them); confirm you own or are licensed to use the artwork before publishing, in particular if it was produced with a third-party tool or model.
- The kit's text was set in **Outfit** and **Inter** (SIL Open Font License, free for commercial use). The fonts are outlined in the SVG/PNG artwork and **not** bundled in the extension, which uses the system font stack, so no font licence text needs shipping. If you ever embed the fonts, include the OFL notice.
- Material Design icons (Apache-2.0) are bundled as SVG paths; Leaflet (BSD-2-Clause), world-atlas/topojson-client (ISC), Natural Earth data (public domain). Attribution is in the README; consider an in-app "About / licences" line before launch.
- The name "Ski Holiday Assistant" is descriptive and generic, so it is hard to protect and may collide with others; check the store and trademark registers if you care.
- SnowSure data: its terms (updated 2026-12-08) allow showing its data in your own app with a visible, followable "Data by SnowSure.com" credit (the panel shows it next to the score inputs) and upstream credits from the `credits` field; general use is "personal, non-commercial". The extension is free, but **Matt: email info@snowsure.ai before a public store release** to confirm a free, open-source extension used by many people is fine, and ask about rate limits per user. Bulk copying needs an API key; the extension only fetches what an analysis needs and caches it.
- Don't imply endorsement by Sunweb, Crystal Ski, Igluski or the AI providers; the description above says so.
