# Ski Holiday Assistant: Privacy Policy

_Last updated: 21 December 2026_

Ski Holiday Assistant is a Chrome extension that rates ski-holiday listings on the booking-site page you are
viewing. It has no server and no account. This policy explains what leaves your browser, when, and where it goes.

## What is sent, and to whom

Nothing is sent until you use the extension on a page. Then:

- **The AI provider you choose** (Anthropic, OpenAI, Google Gemini, DeepSeek, or an OpenAI-compatible endpoint you
  configure, such as a local Ollama server). When you press **Analyse** or **Re-learn site**, or when you have switched
  on auto-analyse for a results page you already analysed, the extension sends:
  - a reduced sample of the page's listing markup and the page address without its query string (only when it
    is learning a site's layout);
  - the listing details it extracted (accommodation name, resort, dates, board, price and what the price includes);
  - weather and altitude figures for those resorts, your travel month and, if you set them, your profile choices
    (for example ability level, priorities and the short note you typed);
  - your API key, as that provider's credential.

  It does not send cookies, form contents, or anything outside the listing area. The full links to each deal's own
  page are kept on your device: while learning a layout the AI sees at most a link's path, never its query string. The provider's own privacy policy and terms apply to what it
  receives.
- **The booking site itself, and then your AI provider, only if you switch on "Read deal pages"** in Settings (off by
  default). When you press **Analyse** (never on auto-analyse), the extension opens up to 5 of the deal pages linked
  from the results page, one at a time, from inside that tab and only on the same site, as if you had clicked them
  (so the site receives its usual requests and cookies). It never opens links to other sites, or checkout, account or
  sign-in pages, and skips pages that show password or payment-card fields. Menus, headers, footers and forms are
  removed, e-mail addresses and phone numbers are masked, and the remaining text (at most about 3,500 characters per
  page, without the page address) is sent to your AI provider in one extra request, to note the board, ski pass,
  distance to the lifts and what the price includes. What it found is kept in memory until you close the browser.
  This needs no extra browser permission.

  With the same setting, the extension also reads the **guest reviews** on those deal pages, and follows at most one
  "see all reviews" link per deal when it stays on the same booking site (never review sites such as TripAdvisor or
  Trustpilot). Reviewer names and avatars are dropped, e-mail addresses, phone numbers
  and @handles are masked, and up to 12 short reviews per deal (at most 300 characters each, about 2,400 per deal),
  with only their month and year, go to your AI provider in the same request, to summarise what guests liked and
  disliked. The site's guest score (for example "8.2/10 from 184 reviews") is read on your device and sent as a number.
- **Guest scores on the results page** (for example Sunweb's "7/10" or a TripAdvisor rating with its review count) are
  read on your device from the listing cards, like the price, whether or not "Read deal pages" is on; they are
  included in the listing data sent to your AI provider when you press Analyse.
- **Open-Meteo** (open-meteo.com): resort or place names (to look up coordinates) and coordinates (to fetch
  historical snow and temperature data). No key or identifier is sent.
- **SnowSure** (snowsure.ai), **only if you switch it on** in Settings: a request for SnowSure's public resort list, then
  requests for the data of each matching resort by SnowSure's own resort id. No listing text, prices, page content or
  key is sent. SnowSure's terms and privacy policy apply.
- **Map tiles, only if you enter a tile URL** in Settings: map tile requests go to the provider you chose.
- **The booking site's image servers:** listing photos are loaded straight from the site you are viewing, without a
  Referer header.

As with any web request, each of these services can see your IP address.

## What is stored on your device

- Your settings and API keys, in Chrome's local extension storage.
- The page layouts the extension has learned, per site.
- Your profile and preferences, and up to 10 pinned deals (name, resort, price, dates, ratings, photo link, the links to
  the results page and to the deal's own page, and the date you pinned it), until you unpin them or remove the extension.
- The log of the latest run, used for the optional debug report. It contains page HTML from the page you analysed and
  never your API key. It is only shared if you download or copy it yourself.
- For the current browser session only, in memory: your top deals (with their links), the auto-analyse state, the AI
  request counter and, if you use "Read deal pages", the details noted from each deal page (including the guest score
  and the AI's review summary; the review text itself is not kept).

If you switch on **"Back up these settings, including the API key, to my Chrome account"** (off by default), your
settings, including the API key, are also stored in Chrome sync storage, which your Google account controls.

## What the developer collects

Nothing. The developer runs no server, receives none of your data, uses no analytics, advertising or tracking, and
sells no data. Your data is not used for anything other than the extension's single purpose, and is not used to
decide creditworthiness or for lending.

## Your choices

- Analysis runs only when you press a button (or turn on auto-analyse, which pauses itself when you leave the site).
- "Read deal pages" is off until you switch it on, and only ever runs when you press Analyse.
- The extension asks for access to each booking site separately, when you first analyse it.
- Avoid analysing logged-in, account or checkout pages. The extension refuses pages that show password or payment-card
  fields, and pages whose address looks like a checkout or account page.
- To delete everything, remove the extension. Re-learn site replaces a site's learned layout; you can turn off sync
  backup and auto-analyse at any time.

## Changes and contact

Changes to this policy are published at this address and in the extension's source code. Questions or requests:
open an issue at <https://github.com/mattwalmsley/ski-holiday-assistant/issues>.
