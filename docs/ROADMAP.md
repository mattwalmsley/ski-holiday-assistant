# Roadmap – Ski Holiday Assistant

Goal: a side-panel Chrome extension that works on any ski-holiday booking site, learns each site's layout with the user's own LLM, and tells the user which deals are snow-sure, good value and right for them.

Rules for every phase: `npm run check` is green; anything fixed against a real page gets a regression test from saved real HTML; bump `version` in the manifest on every change; never commit API keys; every new string goes through the Translator (`static/_locales`).

Priority order: 0 → 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8.

## Status (read from the code, 11 Dec 2026, v0.2.17; Phase 1 added in v0.4.0)

Legend: ✅ done · 🟡 partly · ⬜ not started. This replaces the earlier screenshot-based status.

**Working today**
- ✅ Sunweb learns and extracts (card clustering fixes 0.2.1+); Crystal Ski price-in-sibling-span fix with a real fixture (`test/fixtures/crystalski-real.html`); Igluski works from a reconstructed fixture.
- ✅ LLM adapters (OpenAI/custom, Gemini, Anthropic, DeepSeek) with retry/backoff (jitter, Retry-After, friendly "provider busy" message), model dropdowns per provider.
- ✅ Analysis in batches of 5 (cap 30), partial results, notices section (dismissable, collapsed) with "Retry failed listings".
- ✅ Ratings on cards as 1–5 mountains (core: snow, value, altitude, slope access, inclusions) plus 12 optional AI-rated priorities (après, family, food, bars, luxury, beginners, off-piste, snowboard, spa, quiet, cross-country, off-slope) with weights, a 300-char note, and "estimate" markers when the AI is guessing.
- ✅ Map (offline outlines + bundled cities/airports, optional tile URL), pins for this page / top deals / pinned deals; unverified places drawn hollow.
- ✅ Curated resort facts (190 resorts, from PR #2) used first for coordinates and village altitude; filtered geocoder fallback.
- ✅ Top 5 deals this session (memory only), up to 10 pinned deals (local storage, snapshots, saved-date caveat), auto-analyse with safety rules (one tab/host, debounce, 10 per session).
- ✅ 11 locales (en-GB/US/CA, fr, fr-CA, es, de, de-CH, de-AT, it, ca) with a language picker; AI replies in the chosen language; Intl formatting and units. Translations are machine-drafted and need native review.
- ✅ Brand kit applied (tokens, icons, README, store prep in `docs/chrome-store.md`), light/dark, shared radius/size tokens with a lint test.
- ✅ Debug report (Download/Copy) with no API keys.

**Known gaps (feed the phases below)**
- Phase 0 (0.4.1): real card HTML from Matt's Sunweb (0.2.1) and Igluski (0.2.5) debug reports saved as `sunweb-real.html` / `igluski-real.html`, with CardFinder→sample→extract tests for those and Crystal Ski. These are the *reduced* cards the extension sent to the AI (2 Sunweb cards, 3 Igluski), not full pages; a full saved results page would still be a stronger fixture.
- The snow score is still AI-judged (PR #1 "deterministic snow score" is unmerged); resort facts are used for location but not yet shown with provenance badges.
- Rating scales: cards use 1–5, Top 5 used x/10 (fixed in Phase 1 work: one 1–5 scale).
- Not verified in a real browser: most UI work since 0.2.9 was checked only in headless Chromium with a stubbed extension API.

## Phase 0 – Lock in the Sunweb win
- Confirm it, then save real Sunweb results HTML to `test/fixtures/sunweb-real.html` and add regression tests (CardFinder → sample → extract).
- Keep the debug-report button; confirm it contains no API keys. ✅ (button exists)
- **Done when:** real-HTML fixture tests pass in `npm run check`. ✅ 0.4.1 (`test/realPages.test.ts`; debug reports redact key-shaped strings, tested)

## Phase 1 – Personal fit (skill, discipline, presets) ✅ built in 0.4.0 (needs real-browser check)
- Discipline (ski / snowboard / both) and ability (beginner / intermediate / advanced) as first-class inputs, stored locally, passed to the analyser and used in slope-access scoring.
- Presets that set the selectors in one click. Since 0.5.1 these are generic trip types shown as icon tiles (Beginners, Couple, Family, Friends, Après, Experts, Custom); they set ability and priorities but keep the rider's own ski/snowboard choice. Old saved preset ids migrate to the preset with identical settings, otherwise Custom.
- Optional: "Suggest settings from my note" – the LLM maps the free-text box onto the selectors; the user confirms before applying.
- Split hard filters (budget cap, ski-in/ski-out, board type; max transfer time waits for Phase 6) from soft priorities (weights). Filters remove deals; weights rank them.
- Collapse the 12 dropdowns behind "Customise" once a preset is chosen.
- Show why a deal ranks where it does: top 2–3 factors that moved its score.
- One rating scale everywhere.
- **Done when:** switching discipline/ability visibly changes slope-access reasoning and ranking, and a stated profile can't contradict the selectors without a prompt.

## Phase 2 – Compare and share  ✅ built in 0.5.0 (needs real-browser check)
- Compare view for pinned deals: 2–4 side by side; rows = ratings, price, dates, board, resort facts; differences highlighted; best-in-row marked.
- Share: "Copy summary" for a group chat (plain text with name, dates, price, score, link) and CSV export of pins. Optional PDF later.
- Pins stay local-only and are never sent to the AI.
- Show saved date and "price may have changed" on every exported line.
- **Done when:** a user can pin 3 deals, compare them, and paste a clean summary into WhatsApp in under a minute.

## Phase 3 – Reliability on real pages
- Read search context from the URL where present (dates, duration, participants) instead of guessing the month from card text.
- Pagination/lazy load: re-extract on mutation/scroll; "analyse next pages" is an explicit user action, never silent crawling.
- Price semantics: per person vs total, currency, flights-included flag, board type, duration as typed fields.
- Auto-analyse safety: cap per-session LLM calls, visible usage meter, never run on logged-in or checkout URLs.
- Learning failures show the reason and the debug-report buttons. Re-learn at most once per page load.
- **Done when:** three different Sunweb searches (different resorts/months) work without manual re-learning. 🟡 Built in 0.4.1 and shown with fixtures only (`test/reliability.test.ts`: three search URLs, one learning call, month from each URL); needs checking on live Sunweb.

## Phase 4 – Evidence-based resort data
- Curated dataset (~150 European resorts to start, then extend): altitudes, vertical, piste km by colour, lift counts and types (drag lifts matter for snowboarders), glacier, snowmaking, village-to-lift distance, ski-in/ski-out. Sources: OpenStreetMap (ODbL, attribution), Wikidata (CC0), hand-curation. 🟡 (190 resorts with altitudes, glacier, snowmaking in PR #2)
- Every number in the UI carries a provenance badge: "from data" vs "AI estimate (unverified)".
- Deterministic snow score (altitude, cold days, snowfall, aspect/glacier) that the LLM explains and may adjust within limits; show the inputs. (PR #1)
- Elevation-aware Open-Meteo queries, freezing-level proxy, last-N-years chart per month.
- Links out per resort: official snow report and webcam (user clicks; no scraping).
- One scale everywhere (cards and Top 5). ✅ done in Phase 1 work.
- **Done when:** the same inputs always give the same snow score, and the UI shows which inputs and data source drove it.

## Phase 5 – Price tracking and drop alerts
- For pinned deals only: periodic re-check of the saved listing URL (`chrome.alarms`), local price history, small chart, "dropped £40 since you pinned it", toolbar badge.
- Explicit per-site opt-in (optional host permission), polite schedule (at most daily, few URLs), respect terms/robots. No bulk crawling.
- Reuse the learned schema to read the price; handle "sold out"/changed layout gracefully. Local notifications only.
- **Done when:** a pinned deal whose price changes shows old and new price within a day, with no data leaving the device except the page fetch.

## Phase 6 – Total trip cost and "better week"
- Total-cost view: per person and per day; transfer time/distance from airports; editable estimates for ski hire, lift pass (flag if included), parking, resort tax, baggage.
- "Better week": suggest nearby cheaper/snowier dates using the site's own date filters (user-initiated, rate-limited).
- Group size: split price; mixed-ability groups scored for both.
- **Done when:** two deals compare on all-in cost and the panel proposes an alternative date for a chosen resort.

## Phase 7 – More sites and cross-site matching
- Test on 4+ other sites (Crystal Ski, Inghams, Skiset, Snowtrex, Ski Solutions); a real-HTML fixture for each.
- Cheaper extraction first: JSON-LD/schema.org, then the page's own JSON, then learned selectors. SPAs, iframes, cookie banners.
- Schema health: per-site hit rates, auto-relearn on drops, per-site "forget" in Settings.
- Cross-site matching (resort + fuzzy property name + dates + board) with match confidence.
- **Done when:** at least 3 non-Sunweb sites learn in one or two attempts and one real duplicate is matched.

## Phase 8 – Hardening, branding, privacy, store, revenue
- Branding: brand kit applied ✅; light/dark ✅; label + number alongside colour for ratings ✅ (mountains with X/5).
- Onboarding: first-run wizard, "Test connection" for the AI key, clear explanation of what is sent and when.
- Privacy/permissions: "what will be sent" preview; review `tabs` and optional provider host permissions (see `docs/chrome-store.md`).
- _The remainder of this phase was cut off in the source message; add it here when available._
