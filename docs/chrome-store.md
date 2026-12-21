# Chrome Web Store checklist

Preparation notes for publishing to the Chrome Web Store. The store item was created in December 2026 (draft). Items marked **Maintainer** need
the publisher personally (developer account, legal text, real screenshots).

## 0. Dashboard copy-paste pack

Everything for the first submission, tab by tab. Images are in [`docs/store/`](store/) (also in the project files under
`store-assets/`).

### Package tab
Upload the **store** zip, `ski-holiday-assistant-<version>.zip` from `npm run package` or a GitHub Release (never the
`-unpacked.zip`; see [RELEASING.md](../RELEASING.md)).

### Store listing tab

| Field | What to enter |
|---|---|
| Description | The long description in section 2 below (paste the quoted text without the `>` marks). |
| Category | **Travel** (Lifestyle). If Travel isn't offered, **Tools**. |
| Language | English (United Kingdom). Add other languages later (section 2b). |
| Store icon (128x128) | [`store/store-icon-128.png`](store/store-icon-128.png) |
| Global screenshots (1280x800) | [`store/screenshot-1-compare-deals.png`](store/screenshot-1-compare-deals.png), [`store/screenshot-2-map.png`](store/screenshot-2-map.png), [`store/screenshot-3-dark.png`](store/screenshot-3-dark.png), in that order. Leave *Localised screenshots* empty. |
| Small promo tile (440x280) | [`store/promo-small-440x280.png`](store/promo-small-440x280.png) |
| Marquee promo tile (1400x560, optional) | [`store/promo-marquee-1400x560.png`](store/promo-marquee-1400x560.png) |
| Promo video | Leave empty. |
| Official URL | Leave as "None" (it needs a verified domain). |
| Homepage URL | `https://github.com/mattwalmsley/ski-holiday-assistant` |
| Support URL | `https://github.com/mattwalmsley/ski-holiday-assistant/issues` |
| Mature content | **Off.** |

The screenshots show the real side panel (rendered from the built extension) with example listings and
illustrative ratings, and say so in a footnote. Replace them with captures from a real results page when you can.

**The GitHub URLs only work for reviewers and users once the repository is public.** Until then, use a public page
of your own or make the repo public before submitting.

### Privacy tab

The fields below are in the order the dashboard shows them. Each text box takes up to 1,000 characters.

**Single purpose description**
```
Analyse ski-holiday listings on the booking-site page the user is viewing and rate each deal for snow reliability, value and what is included, using the user's own AI provider and historical weather data.
```

**activeTab justification**
```
Lets the extension read the booking page the user is looking at, only after they click the toolbar icon and press Analyse. This is how it reads the holiday listings on that page.
```

**tabs justification**
```
Reads the address of the active tab so the side panel knows which booking site and results page it is analysing, and checks the tab is still on the same page before showing results so ratings are never shown for the wrong page. If the user switches on the optional auto-analyse feature, it watches that one tab's address so it can analyse the next results page and pause itself when the user leaves the site. The extension does not read or store browsing history.
```

**scripting justification**
```
Injects the extension's own bundled content script into the booking page, only after the user presses Analyse, to find the listing cards and read their name, resort, dates, price and link. If the user switches on the optional "Read deal pages" setting, the same script also loads up to 5 deal pages linked from that results page, on the same site only, so the AI can note what each deal includes, plus at most one same-site "all reviews" page per deal so the AI can summarise the guest reviews. No remote code is injected and nothing is injected automatically.
```

**storage justification**
```
Saves the user's settings and AI API key, the listing layout learned for each booking site (so the AI is not needed again for that site), the user's preferences and profile, up to 10 pinned deals, and the log of the last run for the optional debug report. Everything is stored on the user's device; Chrome sync is used only if the user switches on the settings backup option.
```

**sidePanel justification**
```
The extension's whole interface is a side panel, opened from the toolbar icon next to the booking page, so the user can compare the rated deals while still browsing the results.
```

**Host permission justification**
```
Required hosts: geocoding-api.open-meteo.com and archive-api.open-meteo.com supply historical snowfall and temperature data for each resort. api.openai.com, generativelanguage.googleapis.com, api.anthropic.com and api.deepseek.com receive the analysis request for the AI provider the user chose with their own API key, and list that provider's models. Optional hosts are never granted at install: https://*/* is requested for one booking site at a time, from the user's click, because the extension works on any ski-holiday booking site and the sites cannot be known in advance; https://www.snowsure.ai/* only if the user switches on the optional SnowSure snow data; http://localhost/* only if the user points the extension at a local AI server such as Ollama.
```

> **"Because of the host permission, your extension may require an in-depth review that will delay publishing."**
> This warning appears because the extension can ask for access to any https site (the optional `https://*/*`) and
> lists several AI provider hosts. It is expected for an extension that works on any booking site. It means the first
> review will probably take longer than the usual one to three days; Google doesn't promise a time, and a week or more
> is possible. Clear justifications (above), a working test key (Test instructions tab) and an honest privacy policy
> are what make that review go smoothly. Later updates that don't add permissions are usually reviewed faster.

**Data usage: "What user data do you plan to collect from users now or in the future?"**

| Checkbox | Tick? | Why |
|---|---|---|
| Personally identifiable information | No | No names, emails or ages are read or sent (search birthdates are dropped after counting travellers). |
| Health information | No | |
| Financial and payment information | No | Holiday prices are listing data, not the user's finances; pages with payment fields are refused. |
| Authentication information | **Yes** | The user's own AI API key is stored locally and sent only to their chosen provider. |
| Personal communications | No | |
| Location | No | Resort locations only, never the user's location. |
| Web history | **Yes** | The address (without query string) of the analysed page is sent to the AI provider when it learns a site. Cautious reading. |
| User activity | No | No clicks, keystrokes or browsing are monitored. |
| Website content | **Yes** | Listing text and markup are sent to the user's AI provider when they press Analyse. With the optional "Read deal pages" setting (off by default), trimmed text of up to 5 linked deal pages on the same site is sent too, with up to 12 short guest reviews per deal (reviewer names removed, contact details masked), also only on Analyse. |

**"I certify that the following disclosures are true"**: tick all three (all are true for this extension, and all three
are required):
- I do not sell or transfer user data to third parties, apart from the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

(Sending listing data and the key to the user's own chosen AI provider is the extension's single purpose, which is an approved use.)

**Privacy policy URL**
```
https://github.com/mattwalmsley/ski-holiday-assistant/blob/main/PRIVACY.md
```
It only opens for reviewers once the repository is public. If you'd rather not make the repo public
yet, publish the text of [`PRIVACY.md`](../PRIVACY.md) on any public page you control and use that URL instead.

### Test instructions tab
> The extension needs the user's own AI API key. Settings (gear icon in the side panel) -> choose a provider -> paste the test key provided below -> Save. Then open a ski-holiday results page (for example a search on sunweb.co.uk/ski), click the toolbar icon to open the side panel, and press "Analyse page". Allow access to the site when Chrome asks.

Add a temporary, low-limit key there (revoke it after review). Never put a key in the listing itself.

### Distribution tab
Start with **Unlisted** (only people with the link) to try the store build, then switch to Public.

## 1. Assets

| Asset | Size | Status |
|---|---|---|
| Extension icons | 16/32/48/128 | In the extension (`static/icons/`, wired in the manifest) |
| Store icon | 128x128 | Done: [`docs/store/store-icon-128.png`](store/store-icon-128.png) |
| Small promo tile | 440x280 | Done (optional): [`docs/store/promo-small-440x280.png`](store/promo-small-440x280.png) |
| Marquee promo tile | 1400x560 | Done (optional): [`docs/store/promo-marquee-1400x560.png`](store/promo-marquee-1400x560.png) |
| Screenshots | 1280x800 (or 640x400), 1–5 | Done for the first submission: `docs/store/screenshot-{1,2,3}-*.png` (real panel, example data). **Maintainer: replace with real-page captures when possible.** Real side panel on a real results page, few overlaid words, no mock-ups. Suggested: (1) compare cards on Sunweb, (2) rating weights in Settings, (3) map with cities and airports, (4) Top 5 deals, (5) dark theme. Crop any personal details. |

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
> • Ski pass included? Shown for every deal, with a clearly labelled estimate of the pass price when it isn't.
> • Top 5 deals this session, across different sites.
> • A map of the resorts on the page, with cities and airports.
> • Light, dark or system theme.
> • Optional auto-analyse for the next page of the same search; it pauses by itself when you leave the site.
> • Bring your own AI key: works with Claude, ChatGPT, Gemini, DeepSeek or any OpenAI-compatible endpoint such as Ollama.
> • Top deals and pinned deals open the deal's own page. Optionally, the extension can also read up to 5 deal pages per analysis (same site only, off by default) so the ranking knows the board, ski pass and distance to the lifts, and what guests say in their reviews.
> • Guest review scores shown by the site are part of the ranking (low weight by default, adjustable), with fewer reviews counting for less.
>
> Privacy: page content is sent to the AI provider you choose only when you click Analyse (or when you've switched on auto-analyse). Resort names go to Open-Meteo for weather, and, only if you switch on SnowSure, resort ids go to SnowSure. No account, no analytics, no tracking.
>
> Snow figures are historical estimates, not a forecast. AI output can be wrong; check the resort's own snow reports. This extension is independent and not affiliated with any booking site or AI provider named above.

Keep third-party names (Claude, ChatGPT, Gemini, DeepSeek) to factual compatibility statements; don't use their logos.

## 2b. Localised listing

The extension ships `_locales/` for 11 locales (see README). The store dashboard takes a separate listing per language, so paste the translated `extDescription` (short description, at most 132 characters; a test enforces this) from `static/_locales/<locale>/messages.json`, and translate the long description above. Chrome Web Store language codes are `en-GB`, `en-US`, `en-CA`, `fr`, `fr-CA`, `es`, `de`, `de-CH`, `de-AT`, `it`, `ca`. **All translations are machine-drafted and need native-speaker review before release**, particularly the regional variants (fr_CA, de_CH, de_AT) and ski terms (lift pass / forfait / Skipass / skipass / forfet). Screenshots should be re-taken per language if you want them localised.

## 3. Privacy policy

The policy is [`PRIVACY.md`](../PRIVACY.md) in the repository root; link its public URL in the Privacy tab (section 0). Keep it in step with what the extension sends whenever a feature adds a new destination.

## 4. Permission justifications

Background notes; the exact text to paste is in section 0 (Privacy tab).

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
| (no permission) "Read deal pages" | Optional setting, off by default, and only on a user-started Analyse. The content script, already injected into the results page, fetches up to 5 deal pages on that page's own origin (same-origin requests from the page, as a click would make), one at a time, plus at most one same-origin "all reviews" page linked from each deal page. Links to other sites (including review sites) are never fetched, so no host permission is added. |
| Optional host permission `http://localhost/*` | Lets the user point the extension at a local model server such as Ollama. Requested only if configured. |

No remote code: all scripts, Leaflet, and map data are bundled in the package; the default MV3 CSP applies and there is no `eval`.

**Open items to decide before submitting (suggested, not done):**
1. **Drop `tabs`?** It triggers the "Read your browsing history" warning. `activeTab` is granted when the toolbar icon is clicked and per-site host access covers the analysed site, so it may be replaceable. Needs testing in a real browser (active-tab URL on panel open; `tabs.onUpdated` for the analysed tab; `tabs.get`), so it has not been removed yet.
2. **Make the four AI provider hosts optional** and request only the chosen provider when saving Settings. Fewer install-time warnings ("Read and change data on api.openai.com…"). Also needs a real-browser test.

## 4b. Data usage disclosures (dashboard form)
Superseded by the table in section 0 (Privacy tab).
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
