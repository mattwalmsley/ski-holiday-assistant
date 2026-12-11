# Contributing

Thanks for helping. Bug reports for specific booking sites are especially useful, because every site lays out its
results differently.

## Reporting a site that doesn't work

Open an issue with:
- the site and the kind of page (for example "search results, ski, UK site");
- what happened (error message, wrong price, no cards found);
- the relevant part of the **Debug report** (side panel -> Debug report / Copy), in particular the
  `discovery-test` events with `cardsMatched` and `fieldHits`.

Debug reports contain page HTML and may include personal details from the page. They never include your API key,
but please **read and redact them before posting** (names, emails, booking references, search details you'd rather
not share). Don't post full pages from logged-in or checkout screens.

## Development setup

Requires Node.js 20 or later.

    npm install
    npm run check      # typecheck + tests + build into dist/

Load `dist/` in Chrome at `chrome://extensions` (Developer mode -> Load unpacked). After rebuilding, press
**Reload** on the extension card rather than removing it, so your settings and API key are kept.

[CLAUDE.md](CLAUDE.md) has the directory map and architecture notes; it is written for AI coding agents but is the
most up-to-date overview for humans too.

## Coding rules

- Strict TypeScript, no `any`. Small interfaces, dependencies injected so tests can use fakes.
- No DOM (`document`, `window`) in `src/background/`; it runs in a service worker.
- Model output is data only (selectors, regexes, JSON). Never evaluate it as code.
- Never log, persist or send API keys anywhere except the chosen provider.
- Every fix for a real site comes with a regression test and a small, sanitised HTML fixture in `test/fixtures/`.
  See "Fixing a real site" in CLAUDE.md.
- Bump the version in `static/manifest.json` and `package.json` when the built extension changes.
- `npm run check` must pass.

## Pull requests

Keep PRs focused on one change and fill in the PR template, including what you could not verify in a real browser.
By contributing you agree that your contribution is licensed under the [MIT License](LICENSE).
