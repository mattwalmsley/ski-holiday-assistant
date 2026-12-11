# Ski Holiday Assistant – Brand Kit

Brand idea: **a snow-capped peak with a "verified" badge** – we check the snow before you book.
Tagline: **Know the snow before you book.**
Tone: clear, calm, practical. Alpine blues, one warm accent, plenty of white space.

The tick badge is deliberate: a plain mountain-and-sun in a rounded square is the generic "image placeholder" icon.
Keep the badge on every version of the mark except the 16px icon (where a tick turns to mud, so it is a plain dot).

---

## 1. What is in this kit

| Folder | Contents | Use for |
|---|---|---|
| `icons/` | `icon-16.png`, `icon-32.png`, `icon-48.png`, `icon-128.png`, `icon-512.png` | manifest `icons` + `action.default_icon` |
| `store/` | `store-icon-128.png`, `promo-small-440x280.png`, `promo-marquee-1400x560.png` (+ SVG sources) | Chrome Web Store listing |
| `logo/` | `mark.svg`, `mark-simple.svg`, `mark-mini.svg`, `glyph-*.svg`, `lockup-horizontal*.svg/.png` | headers, docs, README |
| `tokens/` | `tokens.css`, `tokens.ts`, `tokens.json`, `contrast-report.json` | applying the palette in code |
| `preview/` | `brand-overview.png`, `icon-sizes.png` | quick visual reference |
| `source/` | generator scripts; edit `src/tokens.json`, run `npm run build` | regenerating everything |

Icon variants by size: **16px** = peak + plain accent dot; **32/48px** = snow-capped peak + tick badge;
**128px+** = full scene (two peaks, snowcap, tick badge). `icon-128.png` has 16px transparent padding (96px artwork),
and is used both in the manifest and as the store icon.

## 2. Palette

All colours live in `tokens/tokens.json`; CSS and TS are generated from it.

| Family | Role | Key steps |
|---|---|---|
| **Glacier** (blue) | primary, links, focus, brand | 600 `#1D5CC4` buttons · 500 `#2F74E0` · 900 `#0C2548` ink |
| **Alpenglow** (coral) | accent / the verified badge | 500 `#FF6B3D` · text on it: Glacier 900 |
| **Pine** (green) | high snow score | 100 `#D9F4E6` bg · 700 `#137049` text |
| **Amber** | medium snow score | 100 `#FFF1CC` bg · 700 `#7A5400` text |
| **Avalanche** (red) | low snow score, errors | 100 `#FCDEDE` bg · 700 `#A12121` text |
| **Slate** (neutral) | text, surfaces, borders | 800 `#243142` text · 600 `#4B5A6E` muted · 100 `#E1E8F1` border · 25 `#F6F9FD` page |

Semantic tokens (`--c-*`) exist for light and dark; dark applies automatically via `prefers-color-scheme`,
or force it with `<html data-theme="dark">` / `"light"`.

Accessibility: the build **fails** if any pair drops below WCAG AA (28 checks across both themes: text 4.5:1, UI components 3:1).
Examples: body text on page 12.5:1, muted text on surface 7.0:1, white on primary button 6.2:1.
Rule: never put white text on Alpenglow (use Glacier 900), and never use Alpenglow for body text.

## 3. Type

- **Brand / headings / wordmark:** Outfit 600–700 (SIL Open Font License). Used in logo and promo art only – do not bundle it in the extension.
- **Promo body text:** Inter 500.
- **In the extension UI:** keep the system stack (`--font-ui`), no web fonts.

## 4. Logo usage

- Use `lockup-horizontal*` where there is room, the `mark` tile alone elsewhere. Glyph-only files (`glyph-white/ink/colour.svg`) are for use on coloured or photographic backgrounds.
- Clear space: at least one-quarter of the tile width on all sides. Minimum lockup width 160px; minimum tile size 16px.
- Don't recolour the tile, stretch it, rotate it, add effects, or place the lockup on a busy photo.
- Wordmark text is outlined in the SVGs, so they render the same everywhere.

## 5. Hand-off for code (do in this order)

1. **Icons.** Copy `icons/icon-{16,32,48,128}.png` to `static/icons/`. In `static/manifest.json` add:
   ```json
   "icons": { "16": "icons/icon-16.png", "32": "icons/icon-32.png", "48": "icons/icon-48.png", "128": "icons/icon-128.png" },
   "action": { "default_title": "Ski Holiday Assistant",
               "default_icon": { "16": "icons/icon-16.png", "32": "icons/icon-32.png", "48": "icons/icon-48.png", "128": "icons/icon-128.png" } }
   ```
   (Chrome documents 16/32/48/128 as the sizes to register; 128 is used at install and in the store.)
2. **Tokens.** Copy `tokens/tokens.css` to `static/`, add `<link rel="stylesheet" href="tokens.css">` to `sidepanel.html` and `options.html`.
   Optionally copy `tokens.ts` to `src/` if any colour is needed in TypeScript.
3. **Replace hard-coded colours** in `static/sidepanel.html` and `static/options.html`:

   | Current | Use |
   |---|---|
   | page background (none today) | `var(--c-bg)`; cards `var(--c-surface)` |
   | `#1d2733` body text | `var(--c-text)` |
   | `#51606f`, `#6b7785` muted/hint/footer | `var(--c-text-muted)` |
   | `#dde3ea`, `#e5eaf0` borders | `var(--c-border)`; button border `#c4ccd6` -> `var(--c-border-strong)` |
   | `#eef4fc` summary background | `var(--c-surface-sunken)` |
   | `#1a6fd6` primary button | `var(--c-primary)` with text `var(--c-on-primary)`; hover `var(--c-primary-hover)` |
   | `#b3261e` error text | `var(--c-error)` |
   | `.badge.shigh` `#d8f3e0` / `#17622f` | `var(--c-snow-high-bg)` / `var(--c-snow-high-fg)` |
   | `.badge.smid` `#fff0cc` / `#7a5600` | `var(--c-snow-mid-bg)` / `var(--c-snow-mid-fg)` |
   | `.badge.slow` `#fbdcd8` / `#8c1d13` | `var(--c-snow-low-bg)` / `var(--c-snow-low-fg)` |
   | `.flags` red list text `#8c1d13` | `var(--c-snow-low-fg)` |
   | focus outline (none today) | `:focus-visible { outline: 2px solid var(--c-focus-ring); outline-offset: 2px; }` |

4. **Headers.** Side panel: inline `logo/mark.svg` at 22px beside the title "Ski Holiday Assistant" (font `--font-brand` is optional; system font is fine).
   Options page: use `logo/lockup-horizontal.svg` at about 220px wide (or the on-dark one under dark mode).
5. **Check.** `npm run check`, bump `version`, reload the extension, and look at the toolbar icon on both a light and a dark Chrome theme, the side panel in light and dark, and the extensions page.

## 6. Chrome Web Store checklist

| Asset | Size | Status |
|---|---|---|
| Store icon | 128x128 | done – `store/store-icon-128.png` (required) |
| Screenshots | 1280x800 (or 640x400), 1–5 | **still needed** (required) – capture real ones once Sunweb extraction works |
| Small promo tile | 440x280 | done – `store/promo-small-440x280.png` (optional) |
| Marquee promo tile | 1400x560 | done – `store/promo-marquee-1400x560.png` (optional) |

Screenshots should show the real side panel on a real results page, with few words overlaid. Don't use mock-ups or the illustrative card from the marquee as a screenshot.

**Draft listing copy**
- Name: Ski Holiday Assistant
- Summary (120 chars; limit is 132): `Analyse ski holiday deals on any booking site: snow history, value and red flags in a side panel, using your own AI key.`
- Description opener: "Know the snow before you book. Open a ski-holiday results page, click Analyse, and get a snow-reliability score for each deal based on years of historical weather for your travel month, plus value notes and red flags. Works on any booking site: the extension learns each site's layout once. Bring your own AI key (Claude, ChatGPT, Gemini, DeepSeek or a compatible endpoint). Snow figures are historical estimates, not a forecast."
- Privacy: the listing must disclose that page content is sent to the user's chosen AI provider only when they click Analyse (see PLAN.md, Phase 4).

## 7. Regenerating

    cd source && npm install && npm run build

Edit `src/tokens.json` for colours (the build re-checks contrast and regenerates tokens, icons, lockups, promo tiles and previews)
and `src/mark.mjs` for the mark geometry. Output is written to `dist/`.
