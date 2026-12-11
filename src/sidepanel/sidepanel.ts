import type { PanelRequest, PanelResponse, ProgressMessage } from "../messages";
import { CATEGORIES, DEFAULT_WEIGHTS, overallRating, ratingsFor, type Weights } from "../compare/ratings";
import { LeafletMapView, type MapView } from "../map/mapView";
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

async function run(type: "ANALYSE" | "RELEARN"): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) {
    setStatus("No active tab.", true);
    return;
  }
  if (!(await ensureSiteAccess(tab.url))) {
    setStatus("Access to this site was not granted, so I can't read the listings.", true);
    return;
  }
  const month = monthSelect.value === "auto" ? null : Number.parseInt(monthSelect.value, 10);
  const request: PanelRequest = type === "ANALYSE" ? { type, tabId: tab.id, month } : { type, tabId: tab.id };
  analyseBtn.disabled = relearnBtn.disabled = true;
  resultsEl.replaceChildren();
  setStatus("Starting…", false);
  try {
    const response = (await chrome.runtime.sendMessage(request)) as PanelResponse;
    if (response.kind === "report") {
      setStatus("", false);
      render(response.report);
      await deals.record(dealsFromReport(response.report, tab.url ?? ""));
      await renderDeals();
    } else if (response.kind === "error") {
      setStatus(response.error, true);
    }
  } catch (err) {
    setStatus(err instanceof Error ? err.message : String(err), true);
  } finally {
    analyseBtn.disabled = relearnBtn.disabled = false;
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

function setStatus(text: string, isError: boolean): void {
  statusEl.textContent = text;
  statusEl.className = isError ? "status error" : "status";
}

let weights: Weights = DEFAULT_WEIGHTS;

/** Five snowflakes, `stars` of them filled. Screen readers get the number instead of the glyphs. */
function flakes(stars: number, label: string): HTMLElement {
  const wrap = el("span", "flakes");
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
    const head = el("div", "card-head");
    head.append(el("h3", undefined, listing.name));
    if (overall !== null) {
      const score = el("div", "overall");
      score.append(flakes(overall, "Overall"), el("span", "overall-num", overall.toFixed(1)));
      head.append(score);
    }
    card.append(head);
    card.append(el("p", "meta", [listing.location, listing.dates, listing.priceText].filter(Boolean).join(" · ")));

    const grid = el("dl", "ratings");
    for (const category of CATEGORIES) {
      const stars = ratings[category.id];
      if (stars === undefined || weights[category.id] <= 0) continue;
      const value = el("dd");
      value.append(flakes(stars, category.label));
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
    const left = el("div");
    const href = safeHttpUrl(d.pageUrl);
    if (href) {
      const a = el("a", undefined, d.name);
      a.href = href;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.title = "Open the results page this was found on";
      left.append(a);
    } else {
      left.append(el("strong", undefined, d.name));
    }
    left.append(el("div", "site", [d.location, d.dates, d.site].filter(Boolean).join(" · ")));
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
const mapHint = $<HTMLParagraphElement>("map-hint");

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
  mapHint.hidden = pins.length > 0;
  if (pins.length === 0 && mapView === null) return;
  if (mapView === null) {
    void preferences.load().then((p) => {
      if (mapView !== null) return;
      mapView = new LeafletMapView(mapEl, p.tileUrl);
      mapView.onSelect(focusTarget);
      mapView.setPins([...pagePins, ...dealPins]);
    });
    return;
  }
  mapView.setPins(pins);
}

mapSection.addEventListener("toggle", () => mapView?.refresh());
