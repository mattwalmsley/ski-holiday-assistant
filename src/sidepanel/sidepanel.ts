import { AutoAnalyseController, type AutoOutcome, type AutoStatus } from "../auto/autoAnalyser";
import { RunTracker } from "../auto/runTracker";
import { SessionBudget } from "../auto/sessionBudget";
import { hydrateIcons, iconSvg } from "../ui/icons";
import type { PanelRequest, PanelResponse, ProgressMessage } from "../messages";
import { CATEGORIES, DEFAULT_WEIGHTS, overallRating, ratingsFor, type Weights } from "../compare/ratings";
import { LeafletMapView, type MapView } from "../map/mapView";
import { ExtensionOutlines } from "../map/outlines";
import { ExtensionPlaces } from "../map/places";
import { cardId, dealId, dealKey, pinsFromDeals, pinsFromReport, type MapPin } from "../map/pins";
import { DealsStore, dealsFromReport, topDeals } from "../deals/deals";
import { createChromeSettings, sessionArea } from "../settings/chrome";
import { applyTheme, nextTheme, themeButtonLabel } from "../theme";
import type { AnalysisReport, ListingVerdict, ResortClimate } from "../types";

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
};

const monthSelect = $<HTMLSelectElement>("month");
const analyseBtn = $<HTMLButtonElement>("analyse");
const relearnBtn = $<HTMLButtonElement>("relearn");
const statusEl = $<HTMLDivElement>("status");
const resultsEl = $<HTMLDivElement>("results");

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  // textContent only – LLM and page output is never parsed as HTML.
  if (text !== undefined) node.textContent = text;
  return node;
}

const tracker = new RunTracker();
const sourceEl = $<HTMLParagraphElement>("source");
const AUTO_LIMIT = 10;

/** One analysis of one tab. Results are shown only if this is still the latest run and the tab is still on the same page. */
async function execute(tabId: number, url: string, type: "ANALYSE" | "RELEARN", mode: "manual" | "auto"): Promise<AutoOutcome> {
  if (mode === "manual" ? !(await ensureSiteAccess(url)) : !(await hasSiteAccess(url))) {
    setStatus("Access to this site was not granted, so I can't read the listings.", true);
    return "no-access";
  }
  const token = tracker.begin(tabId, url);
  const month = monthSelect.value === "auto" ? null : Number.parseInt(monthSelect.value, 10);
  const request: PanelRequest = type === "ANALYSE" ? { type, tabId, month } : { type, tabId };
  setBusy(true, type === "RELEARN" ? relearnBtn : analyseBtn);
  if (mode === "manual") resultsEl.replaceChildren();
  resultsEl.setAttribute("aria-busy", "true");
  setStatus(mode === "auto" ? "Analysing the new page…" : type === "RELEARN" ? "Re-learning this site…" : "Analysing this page…", false);
  try {
    const response = (await chrome.runtime.sendMessage(request)) as PanelResponse;
    const current = await chrome.tabs.get(tabId).catch(() => null);
    if (!tracker.accepts(token, current?.url ?? null)) {
      // A newer run replaced this one, or the tab moved on: these results belong to another page.
      if (mode === "manual") setStatus("The page changed while I was analysing it, so I discarded those results. Analyse again.", true);
      return "stale";
    }
    if (response.kind === "report") {
      setStatus("", false);
      resultsEl.replaceChildren();
      render(response.report);
      sourceEl.textContent = `Results for ${displayUrl(token.url)}`;
      sourceEl.hidden = false;
      await deals.record(dealsFromReport(response.report, token.url));
      await renderDeals();
      if (mode === "manual") await auto.anchorTo(tabId, token.url); // auto runs are re-anchored by the controller itself
      return "done";
    }
    if (response.kind === "error") {
      setStatus(response.error, true);
      return /couldn't find a list of priced/i.test(response.error) ? "no-listings" : "error";
    }
    return "error";
  } catch (err) {
    setStatus(err instanceof Error ? err.message : String(err), true);
    return "error";
  } finally {
    resultsEl.removeAttribute("aria-busy");
    setBusy(false);
  }
}

function displayUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname}`;
  } catch {
    return url;
  }
}

async function run(type: "ANALYSE" | "RELEARN"): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined || !tab.url) {
    setStatus("No active tab.", true);
    return;
  }
  await execute(tab.id, tab.url, type, "manual");
}

async function hasSiteAccess(url: string): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ origins: [`${new URL(url).origin}/*`] });
  } catch {
    return false;
  }
}

/** Asks (from a user click, as Chrome requires) for permission to read just this site. */
async function ensureSiteAccess(url: string | undefined): Promise<boolean> {
  if (!url) return false;
  let origin: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    origin = `${parsed.origin}/*`;
  } catch {
    return false;
  }
  if (await chrome.permissions.contains({ origins: [origin] })) return true;
  return chrome.permissions.request({ origins: [origin] });
}

let busy = false;

/** Disables both buttons and shows a spinner on the one that was pressed (and beside the status text). */
function setBusy(on: boolean, pressed?: HTMLButtonElement): void {
  busy = on;
  analyseBtn.disabled = relearnBtn.disabled = on;
  for (const b of [analyseBtn, relearnBtn]) {
    b.classList.toggle("busy", on && b === pressed);
    b.querySelector(".spinner")?.remove();
    if (on && b === pressed) b.append(spinner());
    if (b === analyseBtn || b === relearnBtn) b.setAttribute("aria-busy", on && b === pressed ? "true" : "false");
  }
}

function spinner(): HTMLElement {
  const s = el("span", "spinner");
  s.setAttribute("aria-hidden", "true");
  return s;
}

function setStatus(text: string, isError: boolean): void {
  statusEl.className = isError ? "status error" : "status";
  statusEl.replaceChildren(...(busy && !isError && text !== "" ? [spinner()] : []), document.createTextNode(text));
}

let weights: Weights = DEFAULT_WEIGHTS;

/** Five snowflakes, `stars` of them filled. Screen readers get the number instead of the glyphs. */
function flakes(stars: number, label: string): HTMLElement {
  const level = stars >= 4 ? "high" : stars >= 3 ? "mid" : "low";
  const wrap = el("span", `flakes lvl-${level}`);
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", `${label}: ${stars} out of 5`);
  for (let i = 1; i <= 5; i++) {
    const flake = el("span", i <= Math.round(stars) ? "flake on" : "flake", "❄");
    flake.setAttribute("aria-hidden", "true");
    wrap.append(flake);
  }
  return wrap;
}

function render(report: AnalysisReport): void {
  if (report.summary) resultsEl.append(el("p", "summary", report.summary));
  for (const note of report.notes) resultsEl.append(el("p", "note", note));

  const rows = report.listings.map((listing, index) => {
    const ratings = ratingsFor(report, index);
    return { listing, index, ratings, overall: overallRating(ratings, weights) };
  });
  // Best overall first, so the comparison reads top-down; unrated listings sink.
  rows.sort((a, b) => (b.overall ?? -1) - (a.overall ?? -1) || a.index - b.index);

  for (const { listing, index, ratings, overall } of rows) {
    const verdict = report.verdicts.find((v) => v.index === index);
    const card = el("section", "card");
    card.id = cardId(index);
    const main = el("div", "card-main");
    const photo = thumb(listing.imageUrl);
    if (photo) main.append(photo);
    const text = el("div", "card-text");
    const head = el("div", "card-head");
    head.append(el("h3", undefined, listing.name));
    if (overall !== null) {
      const score = el("div", "overall");
      score.append(flakes(overall, "Overall"), el("span", "overall-num", overall.toFixed(1)));
      head.append(score);
    }
    text.append(head);
    text.append(el("p", "meta", [listing.location, listing.dates, listing.priceText].filter(Boolean).join(" · ")));
    main.append(text);
    card.append(main);

    const grid = el("dl", "ratings");
    for (const category of CATEGORIES) {
      const stars = ratings[category.id];
      if (stars === undefined || weights[category.id] <= 0) continue;
      const value = el("dd");
      value.append(flakes(stars, category.label), el("span", "stars-num", `${stars}/5`));
      grid.append(el("dt", undefined, category.label), value);
    }
    card.append(grid);

    if (verdict) {
      const more = el("details", "more");
      more.append(el("summary", undefined, "Why these ratings"), ...verdictBlocks(verdict));
      const climate = report.climate.find((c) => c.resort === listing.location);
      if (climate) more.append(climateTable(climate));
      card.append(more);
    }
    resultsEl.append(card);
  }
  pagePins = pinsFromReport(report, rows.map((r) => r.index));
  updateMap();
}

/** Listing photo straight from the site's CDN: lazy, no Referer sent, and removed if it fails to load. */
function thumb(url: string | undefined): HTMLImageElement | null {
  if (!url?.startsWith("https://")) return null;
  const img = el("img", "thumb");
  img.alt = "";
  img.loading = "lazy";
  img.decoding = "async";
  img.referrerPolicy = "no-referrer";
  img.width = img.height = 80;
  img.addEventListener("error", () => img.remove());
  img.src = url;
  return img;
}

function bucket(score: number): "low" | "mid" | "high" {
  return score >= 7 ? "high" : score >= 4 ? "mid" : "low";
}

function verdictBlocks(v: ListingVerdict): HTMLElement[] {
  const blocks: HTMLElement[] = [
    el("p", undefined, v.reasoning),
    el("p", "value", `Value: ${v.valueNotes}`),
    el("p", "conf", `AI confidence: ${v.confidence}`),
  ];
  if (v.redFlags.length > 0) {
    const ul = el("ul", "flags");
    for (const f of v.redFlags) ul.append(el("li", undefined, f));
    blocks.push(ul);
  }
  return blocks;
}

function climateTable(c: ResortClimate): HTMLElement {
  const details = el("details");
  const alt = c.elevationM !== null ? ` · village ~${Math.round(c.elevationM)}m` : "";
  details.append(el("summary", undefined, `Snow history (month ${c.month}${alt})`));
  const table = el("table");
  const header = el("tr");
  for (const h of ["Year", "Snowfall cm", "Mean °C", "Days <0°C"]) header.append(el("th", undefined, h));
  table.append(header);
  for (const y of c.years) {
    const row = el("tr");
    for (const cell of [y.year, y.snowfallCm, y.meanTempC, y.daysBelowFreezing]) row.append(el("td", undefined, String(cell)));
    table.append(row);
  }
  details.append(table);
  return details;
}

async function fetchDebugReport(): Promise<string> {
  const request: PanelRequest = { type: "GET_DEBUG" };
  const response = (await chrome.runtime.sendMessage(request)) as PanelResponse;
  return response.kind === "debug" ? response.text : "";
}

$("copy-debug").addEventListener("click", () => {
  void (async () => {
    const text = await fetchDebugReport();
    await navigator.clipboard.writeText(text);
    setStatus(`Debug report copied (${Math.round(text.length / 1024)} KB).`, false);
  })().catch((err: unknown) => setStatus(err instanceof Error ? err.message : String(err), true));
});

$("download-debug").addEventListener("click", () => {
  void (async () => {
    const text = await fetchDebugReport();
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "ski-assistant-debug.json";
    link.click();
    URL.revokeObjectURL(url);
    setStatus("Debug report downloaded (check your Downloads folder).", false);
  })().catch((err: unknown) => setStatus(err instanceof Error ? err.message : String(err), true));
});

chrome.runtime.onMessage.addListener((message: ProgressMessage | PanelRequest) => {
  if (message.type === "PROGRESS") setStatus(message.text, false);
});

analyseBtn.addEventListener("click", () => void run("ANALYSE"));
relearnBtn.addEventListener("click", () => void run("RELEARN"));
$("open-options").addEventListener("click", () => void chrome.runtime.openOptionsPage());

const { preferences } = createChromeSettings();
const themeBtn = $<HTMLButtonElement>("theme-toggle");

async function initTheme(): Promise<void> {
  const loaded = await preferences.load();
  weights = loaded.weights;
  let current = loaded.theme;
  const paint = (): void => {
    applyTheme(document.documentElement, current);
    const { icon, label } = themeButtonLabel(current);
    themeBtn.textContent = icon;
    themeBtn.setAttribute("aria-label", label);
    themeBtn.title = label;
  };
  paint();
  themeBtn.addEventListener("click", () => {
    current = nextTheme(current);
    paint();
    void preferences.load().then((p) => preferences.save({ ...p, theme: current }));
  });
}
void initTheme();

const deals = new DealsStore(sessionArea());
const dealsList = $<HTMLOListElement>("deals-list");

function safeHttpUrl(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

async function renderDeals(): Promise<void> {
  const top = topDeals(await deals.all());
  dealPins = pinsFromDeals(top);
  updateMap();
  dealsList.replaceChildren();
  if (top.length === 0) {
    dealsList.append(el("li", "note", "Nothing yet – analyse a results page."));
    return;
  }
  for (const d of top) {
    const li = el("li");
    li.id = dealId(dealKey(d));
    const left = el("div", "deal-main");
    const dealPhoto = thumb(d.imageUrl);
    if (dealPhoto) left.append(dealPhoto);
    const info = el("div");
    const href = safeHttpUrl(d.pageUrl);
    if (href) {
      const a = el("a", undefined, d.name);
      a.href = href;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.title = "Open the results page this was found on";
      info.append(a);
    } else {
      info.append(el("strong", undefined, d.name));
    }
    info.append(el("div", "site", [d.location, d.dates, d.site].filter(Boolean).join(" · ")));
    left.append(info);
    const right = el("div");
    right.append(el("div", `badge s${bucket(d.snowScore)}`, `❄ ${d.snowScore}/10`));
    right.append(el("div", "site", d.priceText ?? ""));
    li.append(left, right);
    dealsList.append(li);
  }
}

$("clear-deals").addEventListener("click", () => void deals.clear().then(renderDeals));
void renderDeals();

// Pick up weight/theme changes made on the settings page without reopening the panel.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && changes["preferences"]) {
    void preferences.load().then((p) => {
      weights = p.weights;
      applyTheme(document.documentElement, p.theme);
    });
  }
});

// --- Map: pins for this page's resorts and the session's top deals; clicking a pin focuses its card.
let pagePins: MapPin[] = [];
let dealPins: MapPin[] = [];
let mapView: MapView | null = null;
const mapSection = $<HTMLDetailsElement>("map-section");
const mapEl = $<HTMLDivElement>("map");
const mapNote = $<HTMLParagraphElement>("map-note");

function focusTarget(pin: MapPin): void {
  const target = document.getElementById(pin.targetId);
  if (!target) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
  target.classList.add("pulse");
  window.setTimeout(() => target.classList.remove("pulse"), 1600);
}

function updateMap(): void {
  const pins = [...pagePins, ...dealPins];
  const first = mapSection.hidden && pins.length > 0;
  mapSection.hidden = pins.length === 0;
  if (first) mapSection.open = true;
  if (pins.length === 0) return;
  if (mapView === null) {
    void preferences.load().then((p) => {
      if (mapView !== null) return;
      mapView = new LeafletMapView(mapEl, {
        tileUrl: p.tileUrl,
        outlines: new ExtensionOutlines(chrome.runtime.getURL("countries-50m.json"), (url) => fetch(url)),
        places: new ExtensionPlaces(chrome.runtime.getURL("places.json"), (url) => fetch(url)),
        onTileProblem: (message) => { mapNote.textContent = message; mapNote.hidden = false; },
      });
      mapView.onSelect(focusTarget);
      mapView.setPins([...pagePins, ...dealPins]);
    });
    return;
  }
  mapView.setPins(pins);
}

mapSection.addEventListener("toggle", () => mapView?.refresh());

// --- Auto-analyse: see src/auto/autoAnalyser.ts for the safety rules.
const session = sessionArea();
const autoBox = $<HTMLInputElement>("auto");
const autoStatusEl = $<HTMLParagraphElement>("auto-status");
const AUTO_KEY = "autoEnabled";

const PAUSE_TEXT: Readonly<Record<string, (host: string) => string>> = {
  "left-site": (h) => `Paused: you left ${h}. Analyse a results page to carry on.`,
  "left-results": (h) => `Paused: this isn't a results page on ${h}. Analyse one to carry on.`,
  "no-listings": () => "Paused: no priced listings found on that page.",
  "no-access": () => "Paused: I don't have access to this site yet. Press Analyse page once to allow it.",
  limit: () => `Paused: reached ${AUTO_LIMIT} auto-analyses this session. Analyse manually, or untick and retick the box to reset.`,
  error: () => "Paused: the last auto-analysis failed (see the message above).",
};

function showAutoStatus(status: AutoStatus): void {
  autoStatusEl.className = status.mode === "paused" ? "auto-status paused" : "auto-status";
  autoStatusEl.hidden = !status.enabled;
  if (!status.enabled) return;
  const host = status.host ?? "this site";
  const text =
    status.mode === "paused" ? (PAUSE_TEXT[status.reason ?? "error"] ?? PAUSE_TEXT["error"])?.(host) ?? ""
    : status.mode === "waiting" ? "Page changed, analysing in a moment…"
    : status.mode === "running" ? "Analysing the new page…"
    : status.mode === "watching" ? `Watching ${host} · ${status.used} of ${status.limit} auto-analyses used this session.`
    : "On. Analyse a results page to start watching it.";
  autoStatusEl.replaceChildren(iconSvg(status.mode === "paused" ? "pause" : "sync"), document.createTextNode(` ${text}`));
}

const auto = new AutoAnalyseController({
  run: async (tabId, url) => execute(tabId, url, "ANALYSE", "auto"),
  scheduler: { set: (fn, ms) => window.setTimeout(fn, ms), clear: (h) => window.clearTimeout(h as number) },
  budget: new SessionBudget(session),
  onStatus: showAutoStatus,
  now: () => Date.now(),
  limit: AUTO_LIMIT,
  debounceMs: 2000,
  minGapMs: 5000,
});

autoBox.addEventListener("change", () => {
  void session.set({ [AUTO_KEY]: autoBox.checked });
  void auto.setEnabled(autoBox.checked);
});
void session.get(AUTO_KEY).then((v) => {
  autoBox.checked = v[AUTO_KEY] === true;
  void auto.setEnabled(autoBox.checked, false); // reopening the panel must not refill the budget
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url !== undefined || changeInfo.status === "complete") auto.onNavigated(tabId, tab.url, tab.active);
});
chrome.tabs.onRemoved.addListener((tabId) => auto.tabClosed(tabId));

hydrateIcons(document);
