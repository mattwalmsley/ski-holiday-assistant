import { AutoAnalyseController, type AutoOutcome, type AutoStatus } from "../auto/autoAnalyser";
import { RunTracker } from "../auto/runTracker";
import { SessionBudget } from "../auto/sessionBudget";
import { hydrateIcons, iconSvg } from "../ui/icons";
import { MountainRating } from "../ui/mountainRating";
import { Toast } from "../ui/toast";
import { LiftPassView, liftPassLabel } from "../ui/liftPassView";
import { ReviewView, guestRatingLabel } from "../ui/reviewView";
import { englishTranslator } from "../i18n/english";
import { translatorFromPreferences } from "../i18n/chromeLoader";
import { LocaleFormat } from "../i18n/format";
import { localizeDocument } from "../i18n/localize";
import type { Translator } from "../i18n/translator";
import type { CardsChangedMessage, PanelRequest, PanelResponse, ProgressMessage } from "../messages";
import { ReliabilityPanel, waitForTabLoad } from "./reliabilityPanel";
import { enabledInterests, INTEREST_CATEGORIES } from "../compare/interests";
import { ALL_CATEGORIES, DEFAULT_WEIGHTS, guessedCategories, ratingsFor, type Weights } from "../compare/ratings";
import { overallScore, rankOrder } from "../compare/rank";
import { ProfileEditor, type ProfileState } from "../ui/profileEditor";
import { explainRanking, failedFilter, NO_FILTERS, type Filters } from "../compare/profile";
import { NoticeBoard, NoticesView } from "../ui/notices";
import { mergeRetry } from "../analysis/retry";
import { snowBreakdownView } from "../snow/breakdownView";
import { LeafletMapView, type MapView } from "../map/mapView";
import { ExtensionOutlines } from "../map/outlines";
import { ExtensionPlaces } from "../map/places";
import { cardId, dealId, dealKey, pinnedElementId, pinsFromDeals, pinsFromPinned, pinsFromReport, type MapPin } from "../map/pins";
import { DealsStore, dealsFromReport, topDeals } from "../deals/deals";
import { dealHref } from "../dom/dealLink";
import { createChromeSettings, localArea, sessionArea } from "../settings/chrome";
import { buildComparison, MAX_COMPARE, MIN_COMPARE } from "../pinned/compare";
import { pinsCsv, summaryText } from "../pinned/export";
import { bundledResortFacts } from "../resorts/bundled";
import { MAX_PINNED, PinnedStore, pinFromDeal, pinFromListing, pinnedScore, type PinnedDeal } from "../pinned/pinned";
import { applyTheme, nextTheme, themeButtonLabel } from "../theme";
import type { AnalysisReport, ListingVerdict, ReportNotice, ResortClimate } from "../types";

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

// Strings come from the translator; the HTML ships English inline until `initLanguage` swaps them.
let tr: Translator = englishTranslator();
let format = new LocaleFormat(tr);
let mountains = new MountainRating(document, tr);
let passView = new LiftPassView(document, tr, format);
let reviewView = new ReviewView(document, tr, format);
const t = (key: string, ...subs: ReadonlyArray<string | number>): string => tr.t(key, ...subs);

const toast = new Toast(document);

const board = new NoticeBoard();
const noticesView = new NoticesView(document, () => tr, board, {
  box: $<HTMLDetailsElement>("notices"),
  count: $("notices-count"),
  list: $("notices-list"),
  clearButton: $<HTMLButtonElement>("notices-clear"),
  retryButton: $<HTMLButtonElement>("notices-retry"),
  live: $("notices-live"),
});

const tracker = new RunTracker();
const sourceEl = $<HTMLParagraphElement>("source");
const reliability = new ReliabilityPanel(
  {
    usage: $("usage"), usageText: $("usage-text"), usageReset: $<HTMLButtonElement>("usage-reset"),
    nextPage: $<HTMLButtonElement>("next-page"), moreCards: $("more-cards"), moreCardsText: $("more-cards-text"),
    moreCardsButton: $<HTMLButtonElement>("more-cards-analyse"), troubleshooting: $<HTMLDetailsElement>("troubleshooting"),
    downloadReport: $<HTMLButtonElement>("download-debug"),
  },
  {
    t,
    send: async (request) => (await chrome.runtime.sendMessage(request)) as PanelResponse,
    analyse: async (tabId, url) => void (await execute(tabId, url, "ANALYSE", "manual")),
    autoAnalyseOn: () => autoBox.checked,
    navigate: async (tabId, url) => void (await chrome.tabs.update(tabId, { url })),
    waitForLoad: waitForTabLoad,
    format: (n) => format.number(n, 0),
  },
);
const AUTO_LIMIT = 10;

/** One analysis of one tab. Results are shown only if this is still the latest run and the tab is still on the same page. */
async function execute(tabId: number, url: string, type: "ANALYSE" | "RELEARN", mode: "manual" | "auto"): Promise<AutoOutcome> {
  if (mode === "manual" ? !(await ensureSiteAccess(url)) : !(await hasSiteAccess(url))) {
    setStatus(t("statusNoAccess"), true);
    return "no-access";
  }
  const token = tracker.begin(tabId, url);
  lastRun = { tabId, url, type };
  board.clear(); // notices belong to one analysis
  const month = monthSelect.value === "auto" ? null : Number.parseInt(monthSelect.value, 10);
  const userStarted = mode === "manual";
  const request: PanelRequest = type === "ANALYSE" ? { type, tabId, month, userStarted } : { type, tabId, userStarted };
  setBusy(true, type === "RELEARN" ? relearnBtn : analyseBtn);
  if (mode === "manual") resultsEl.replaceChildren(skeleton());
  resultsEl.setAttribute("aria-busy", "true");
  setStatus(mode === "auto" ? t("statusAnalysingAuto") : type === "RELEARN" ? t("statusRelearning") : t("statusAnalysing"), false);
  try {
    const response = (await chrome.runtime.sendMessage(request)) as PanelResponse;
    const current = await chrome.tabs.get(tabId).catch(() => null);
    if (!tracker.accepts(token, current?.url ?? null)) {
      // A newer run replaced this one, or the tab moved on: these results belong to another page.
      if (mode === "manual") setStatus(t("statusStale"), true);
      return "stale";
    }
    if (response.kind === "report") {
      setStatus("", false);
      resultsEl.replaceChildren();
      board.set(noticesOf(response.report));
      showFiltered = false;
      render(response.report);
      sourceEl.textContent = t("resultsFor", displayUrl(token.url));
      sourceEl.hidden = false;
      await deals.record(dealsFromReport(response.report, token.url));
      await renderDeals();
      if (mode === "manual") await auto.anchorTo(tabId, token.url); // auto runs are re-anchored by the controller itself
      reliability.shownResults(tabId, token.url);
      return "done";
    }
    if (response.kind === "error") {
      setStatus(response.error, true);
      reliability.failed(response.code);
      return response.code === "no-listings" ? "no-listings" : "error";
    }
    return "error";
  } catch (err) {
    setStatus(err instanceof Error ? err.message : String(err), true);
    return "error";
  } finally {
    resultsEl.querySelector(".skeleton")?.remove();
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
    setStatus(t("statusNoTab"), true);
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
    if (on && b === pressed) b.prepend(spinner());
    if (b === analyseBtn || b === relearnBtn) b.setAttribute("aria-busy", on && b === pressed ? "true" : "false");
  }
}

/** Placeholder cards with a shimmer while a manual run is in progress; replaced by the results. */
function skeleton(): HTMLElement {
  const wrap = el("div", "skeleton");
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", t("loadingResults"));
  for (let i = 0; i < 2; i++) {
    const card = el("div", "skeleton-card");
    card.append(el("span", "sk sk-thumb"), el("span", "sk sk-title"), el("span", "sk sk-line"), el("span", "sk sk-line short"));
    wrap.append(card);
  }
  return wrap;
}

function spinner(): HTMLElement {
  const s = el("span", "spinner");
  s.setAttribute("aria-hidden", "true");
  return s;
}

/** Where "Try again" on an error banner goes; set by each manual or automatic run. */
let lastRun: { tabId: number; url: string; type: "ANALYSE" | "RELEARN" } | null = null;

function setStatus(text: string, isError: boolean): void {
  statusEl.className = isError ? "status error" : "status";
  statusEl.setAttribute("role", isError ? "alert" : "status"); // errors are announced at once
  statusEl.replaceChildren(...(busy && !isError && text !== "" ? [spinner()] : []), document.createTextNode(text));
  if (isError && text !== "") {
    const actions = el("span", "status-actions");
    const run = lastRun;
    if (run) {
      const again = el("button", undefined, t("errorRetry"));
      again.type = "button";
      again.addEventListener("click", () => void execute(run.tabId, run.url, run.type, "manual"));
      actions.append(again);
    }
    const dismiss = el("button", undefined, t("noticeDismiss"));
    dismiss.type = "button";
    dismiss.addEventListener("click", () => setStatus("", false));
    actions.append(dismiss);
    statusEl.append(actions);
  }
}

let weights: Weights = DEFAULT_WEIGHTS;
let filters: Filters = NO_FILTERS;
/** "Show anyway": reveal deals hidden by the filters until the next analysis. */
let showFiltered = false;

let lastReport: AnalysisReport | null = null;

/** The report's notices; older reports only had plain-text notes. */
const noticesOf = (report: AnalysisReport): readonly ReportNotice[] =>
  report.notices ?? report.notes.map((text, i) => ({ id: `note:${i}`, severity: "warning" as const, text }));

function render(report: AnalysisReport): void {
  lastReport = report;
  if (report.summary) resultsEl.append(el("p", "summary", report.summary));

  // Best overall first, ranked exactly like Top 5 and the pinned list (compare/rank.ts); unrated listings sink.
  const rows = rankOrder(report.listings.map((listing, index) => {
    const ratings = ratingsFor(report, index);
    const snowScore = report.verdicts.find((v) => v.index === index)?.snowScore ?? null;
    return { listing, index, ratings, snowScore, price: listing.price, overall: overallScore({ ratings }, weights) };
  }), weights);

  const hidden = rows.filter((r) => failedFilter(r.listing, report.verdicts.find((v) => v.index === r.index)?.convenience, filters) !== null);
  if (hidden.length > 0) {
    const bar = el("p", "filters-note");
    bar.append(el("span", undefined, t("filtersHidden", hidden.length)));
    const toggle = el("button", "link-button", t(showFiltered ? "filtersHide" : "filtersShowAnyway"));
    toggle.type = "button";
    toggle.addEventListener("click", () => {
      showFiltered = !showFiltered;
      resultsEl.replaceChildren();
      render(report);
    });
    bar.append(toggle);
    resultsEl.append(bar);
  }
  const hiddenIndexes = new Set(showFiltered ? [] : hidden.map((r) => r.index));

  for (const { listing, index, ratings, overall } of rows) {
    if (hiddenIndexes.has(index)) continue;
    const verdict = report.verdicts.find((v) => v.index === index);
    const card = el("section", "card");
    card.id = cardId(index);
    const main = el("div", "card-main");
    const photo = thumb(listing.imageUrl);
    if (photo) main.append(photo);
    const text = el("div", "card-text");
    const head = el("div", "card-head");
    const title = el("h3");
    // Only the deal's own page is worth a link here: the results page is already open in the tab.
    title.append(listing.detailUrl && lastRun ? dealNameLink(listing.name, listing.detailUrl, lastRun.url, "span") : el("span", undefined, listing.name));
    head.append(title);
    const cardPin = lastRun ? pinFromListing(report, index, lastRun.url, weights) : null;
    if (cardPin) head.append(pinButton(cardPin));
    if (overall !== null) {
      const score = el("div", "overall");
      score.append(mountains.render(overall, t("overall")), el("span", "overall-num", format.rating(overall)));
      head.append(score);
    }
    text.append(head);
    text.append(el("p", "meta", [listing.location, listing.dates, listing.priceText].filter(Boolean).join(" · ")));
    text.append(passView.render(listing, verdict));
    const reviewsLine = reviewView.chip(listing);
    if (reviewsLine) text.append(reviewsLine);
    main.append(text);
    card.append(main);

    const guesses = guessedCategories(report, index);
    const grid = el("dl", "ratings");
    for (const category of ALL_CATEGORIES) {
      const stars = ratings[category.id];
      if (stars === undefined || weights[category.id] <= 0) continue;
      const value = el("dd");
      const guessed = guesses.has(category.id);
      // The chip sits on the left in its own reserved slot, so every row's mountains and X/5 line up.
      const slot = el("span", "guess-slot");
      if (guessed) {
        const marker = el("span", "guess", t("guessMarker"));
        marker.title = t("guessTitle");
        slot.append(marker);
      }
      value.append(slot, mountains.render(stars, t(category.labelKey), guessed), el("span", "stars-num", `${format.number(stars)}/5`));
      grid.append(el("dt", undefined, t(category.labelKey)), value);
    }
    card.append(grid);
    const why = explainRanking(ratings, weights);
    const label = (ids: readonly { id: string }[]): string => ids.map((f) => t(ALL_CATEGORIES.find((c) => c.id === f.id)?.labelKey ?? f.id)).join(", ");
    if (why.up.length > 0) card.append(el("p", "why-up", t("rankUp", label(why.up))));
    if (why.down.length > 0) card.append(el("p", "why-down", t("rankDown", label(why.down))));

    if (verdict) {
      const more = el("details", "more");
      more.append(el("summary", undefined, t("whyRatings")), ...verdictBlocks(verdict));
      const reviews = reviewView.details(listing);
      if (reviews) more.append(reviews);
      const climate = report.climate.find((c) => c.resort === listing.location);
      const breakdown = snowBreakdownView(document, tr, format, verdict.snow, climate);
      if (breakdown) more.append(breakdown);
      if (climate) more.append(climateTable(climate));
      card.append(more);
    }
    resultsEl.append(card);
  }
  pagePins = pinsFromReport(report, rows.filter((r) => !hiddenIndexes.has(r.index)).map((r) => r.index));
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

const CONFIDENCE_KEY: Readonly<Record<ListingVerdict["confidence"], string>> = { low: "confLow", medium: "confMedium", high: "confHigh" };

function verdictBlocks(v: ListingVerdict): HTMLElement[] {
  const blocks: HTMLElement[] = [
    el("p", undefined, v.reasoning),
    el("p", "value", t("valueLine", v.valueNotes)),
    el("p", "conf", t("confidenceLine", t(CONFIDENCE_KEY[v.confidence]))),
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
  const alt = c.elevationM !== null ? t("villageAltitude", format.height(c.elevationM)) : "";
  details.append(el("summary", undefined, t("snowHistory", format.month(c.month), alt)));
  const table = el("table");
  const header = el("tr");
  for (const h of [t("thYear"), t("thSnowfall"), t("thMeanTemp"), t("thFreezingDays")]) header.append(el("th", undefined, h));
  table.append(header);
  for (const y of c.years) {
    const row = el("tr");
    for (const cell of [String(y.year), format.snowfall(y.snowfallCm), format.temperature(y.meanTempC), format.number(y.daysBelowFreezing, 0)]) row.append(el("td", undefined, cell));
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
    toast.show(t("debugCopied", Math.round(text.length / 1024)));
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
    toast.show(t("debugDownloaded"));
  })().catch((err: unknown) => setStatus(err instanceof Error ? err.message : String(err), true));
});

chrome.runtime.onMessage.addListener((message: ProgressMessage | PanelRequest | CardsChangedMessage) => {
  if (message.type === "PROGRESS") setStatus(message.text, false);
  if (message.type === "CARDS_CHANGED") reliability.cardsChanged(message);
});
void reliability.refreshUsage();

analyseBtn.addEventListener("click", () => void run("ANALYSE"));
relearnBtn.addEventListener("click", () => void run("RELEARN"));
$("open-options").addEventListener("click", () => void chrome.runtime.openOptionsPage());

const { preferences } = createChromeSettings();
const themeBtn = $<HTMLButtonElement>("theme-toggle");

/** Loads the chosen language, then fills the static page, the month list and every later string. */
async function initLanguage(): Promise<void> {
  tr = await translatorFromPreferences(preferences);
  format = new LocaleFormat(tr);
  mountains = new MountainRating(document, tr);
  passView = new LiftPassView(document, tr, format);
  reviewView = new ReviewView(document, tr, format);
  localizeDocument(document, tr);
  noticesView.render();
  const autoOption = monthSelect.options[0];
  monthSelect.replaceChildren(...(autoOption ? [autoOption] : []));
  for (const m of [12, 1, 2, 3, 4]) monthSelect.add(new Option(format.month(m), String(m)));
  $("empty-body").textContent = t("emptyBody", t("btnAnalyse"));
}

/** Rates only the listings that failed before, and merges them into the report on screen. */
$("notices-retry").addEventListener("click", () => {
  const report = lastReport;
  const indexes = board.retryIndexes;
  if (!report || indexes.length === 0 || busy) return;
  const button = $<HTMLButtonElement>("notices-retry");
  button.disabled = true;
  setStatus(t("statusRetrying"), false);
  void (async () => {
    try {
      const response = (await chrome.runtime.sendMessage({ type: "RETRY", report, indexes } satisfies PanelRequest)) as PanelResponse;
      if (response.kind === "retry" && lastReport === report) {
        const merged = mergeRetry(report, response.result);
        setStatus("", false);
        resultsEl.replaceChildren();
        board.set(noticesOf(merged));
        render(merged);
        const current = lastRun?.url;
        if (current) {
          await deals.record(dealsFromReport(merged, current));
          await renderDeals();
        }
      } else if (response.kind === "error") {
        setStatus(response.error, true);
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err), true);
    } finally {
      button.disabled = false;
    }
  })();
});

const createProfileEditor = (): ProfileEditor => new ProfileEditor(document, tr, {
  suggest: async (note) => {
    const response = (await chrome.runtime.sendMessage({ type: "SUGGEST", note } satisfies PanelRequest)) as PanelResponse;
    if (response.kind === "suggestion") return response.suggestion;
    throw new Error(response.kind === "error" ? response.error : "No suggestion");
  },
});

/** Quick access to the traveller profile without opening Settings; saved as soon as something changes. */
function mountProfile(state: ProfileState): void {
  const editor = createProfileEditor(); // built after the language loads, so its labels are translated
  editor.mount($("priorities-body"), state);
  editor.onChange((next) => {
    void (async () => {
      const prefs = await preferences.load();
      weights = { ...prefs.weights, ...next.weights };
      filters = next.filters;
      showFiltered = false;
      await preferences.save({ ...prefs, weights, note: next.note, discipline: next.discipline, ability: next.ability, preset: next.preset, filters: next.filters });
      void renderDeals();
      void renderPinned();
      if (lastReport) {
        resultsEl.replaceChildren();
        render(lastReport);
        // Priorities switched on after the analysis have no ratings yet; a changed profile also changes the slope-access reasoning.
        const rated = new Set(lastReport.verdicts.flatMap((v) => Object.keys(v.interests ?? {})));
        if (enabledInterests(weights).some((c) => !rated.has(c.id))) setStatus(t("rerunHint"), false);
      }
    })();
  });
}

async function initTheme(): Promise<void> {
  await initLanguage();
  const loaded = await preferences.load();
  weights = loaded.weights;
  filters = loaded.filters;
  // The first render ran before the language and the user's priorities were loaded.
  void renderDeals();
  void renderPinned();
  mountProfile({ preset: loaded.preset, discipline: loaded.discipline, ability: loaded.ability, filters: loaded.filters, weights: loaded.weights, note: loaded.note });
  let current = loaded.theme;
  const paint = (): void => {
    applyTheme(document.documentElement, current);
    const { icon, label } = themeButtonLabel(current, tr);
    themeBtn.replaceChildren(iconSvg(icon, 18));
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
const pinnedStore = new PinnedStore(localArea());
let pinnedDeals: PinnedDeal[] = [];
const dealsList = $<HTMLOListElement>("deals-list");

/**
 * The deal name as a link to the deal's own page, or (when the card had no link) to the results page scrolled
 * to the deal. Plain text when neither is a usable http(s) URL.
 */
function dealNameLink(name: string, dealUrl: string | undefined, pageUrl: string, fallbackTag: "strong" | "h3" | "span"): HTMLElement {
  const href = dealHref(dealUrl, pageUrl, name);
  if (!href) return el(fallbackTag, undefined, name);
  const a = el("a", "deal-link", name);
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.title = t(dealUrl ? "dealOpenDealTitle" : "dealOpenTitle");
  return a;
}

async function renderDeals(): Promise<void> {
  const top = topDeals((await deals.all()).filter((d) => filters.maxPrice === null || d.price === null || d.price <= filters.maxPrice), weights);
  dealPins = pinsFromDeals(top, weights);
  updateMap();
  dealsList.replaceChildren();
  if (top.length === 0) {
    dealsList.append(el("li", "note", t("dealsEmpty")));
    return;
  }
  for (const d of top) {
    const li = el("li");
    li.id = dealId(dealKey(d));
    const left = el("div", "deal-main");
    const dealPhoto = thumb(d.imageUrl);
    if (dealPhoto) left.append(dealPhoto);
    const info = el("div");
    info.append(dealNameLink(d.name, d.dealUrl, d.pageUrl, "strong"));
    info.append(el("div", "site", [d.location, d.dates, d.site].filter(Boolean).join(" · ")));
    left.append(info);
    const right = el("div");
    const top = el("div", "deal-top");
    const score = overallScore(d, weights);
    if (score !== null) top.append(mountains.scoreBadge(score, format.rating(score), t("overall")));
    top.append(pinButton(pinFromDeal(d, weights)));
    right.className = "deal-side";
    right.append(top, el("div", "price", d.priceText ?? ""));
    li.append(left, right);
    dealsList.append(li);
  }
}

/** A Pin/Unpin toggle for one deal; every such button is kept in step by `syncPinButtons`. */
function pinButton(deal: PinnedDeal): HTMLButtonElement {
  const button = el("button", "icon ghost pin-btn");
  button.type = "button";
  button.dataset["pinId"] = deal.id;
  button.dataset["pinName"] = deal.name;
  paintPin(button, pinnedDeals.some((p) => p.id === deal.id));
  button.addEventListener("click", () => void togglePin(deal));
  return button;
}

/** Filled pin when pinned, outline when not; the tooltip and label say what a click will do. */
function paintPin(button: HTMLButtonElement, pinned: boolean): void {
  if (button.getAttribute("aria-pressed") === String(pinned)) return; // unchanged: keep the icon (and any animation) in place
  const label = pinned ? t("unpinButton") : t("pinButton");
  button.replaceChildren(iconSvg(pinned ? "pinFilled" : "pin", 16));
  button.title = label;
  button.setAttribute("aria-pressed", String(pinned));
  button.setAttribute("aria-label", `${label}: ${button.dataset["pinName"] ?? ""}`);
}

function syncPinButtons(): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>("button[data-pin-id]")) {
    paintPin(button, pinnedDeals.some((p) => p.id === button.dataset["pinId"]));
  }
}

async function togglePin(deal: PinnedDeal): Promise<void> {
  if (pinnedDeals.some((p) => p.id === deal.id)) {
    await pinnedStore.remove(deal.id);
    toast.show(t("toastUnpinned"), "info");
  } else if ((await pinnedStore.add(deal)) === "full") {
    $<HTMLDetailsElement>("pinned-box").open = true;
    setStatus(t("pinnedFull", MAX_PINNED), false);
  } else {
    toast.show(t("toastPinned"));
    popPinButtons(deal.id);
  }
  await renderPinned();
}

/** A one-off "pop" on every button for this deal (CSS animation; none with reduced motion). */
function popPinButtons(id: string): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>("button[data-pin-id]")) {
    if (button.dataset["pinId"] !== id) continue;
    button.classList.remove("pop");
    void button.offsetWidth; // restart the animation
    button.classList.add("pop");
    button.addEventListener("animationend", () => button.classList.remove("pop"), { once: true });
  }
}

/** Ids of the pinned deals ticked for comparing, copying or exporting. */
const selectedPins = new Set<string>();
/** Ids of the deals in the open comparison, so it can be redrawn when scores or the order change. */
let comparedPins: ReadonlySet<string> = new Set();

async function renderPinned(): Promise<void> {
  // Shown, compared and exported in rank order under the current priorities, like the results list and Top 5.
  pinnedDeals = rankOrder(await pinnedStore.all(), weights);
  for (const id of [...selectedPins]) if (!pinnedDeals.some((p) => p.id === id)) selectedPins.delete(id);
  const box = $<HTMLDetailsElement>("pinned-box");
  const list = $("pinned-list");
  $("pinned-count").textContent = `${pinnedDeals.length}/${MAX_PINNED}`;
  const full = $("pinned-full");
  full.hidden = pinnedDeals.length < MAX_PINNED;
  full.textContent = t("pinnedFull", MAX_PINNED);
  $("pinned-clear").hidden = pinnedDeals.length === 0;
  list.replaceChildren();
  if (pinnedDeals.length === 0) list.append(el("li", "note", t("pinnedEmpty")));
  for (const p of pinnedDeals) {
    const li = el("li");
    li.id = pinnedElementId(p.id);
    const pick = el("input", "pin-pick");
    pick.type = "checkbox";
    pick.checked = selectedPins.has(p.id);
    pick.setAttribute("aria-label", t("cmpSelect", p.name));
    pick.addEventListener("change", () => {
      if (pick.checked) selectedPins.add(p.id);
      else selectedPins.delete(p.id);
    });
    const main = el("div", "pin-main");
    const photo = thumb(p.imageUrl);
    if (photo) main.append(photo);
    const info = el("div");
    info.append(dealNameLink(p.name, p.dealUrl, p.pageUrl, "strong"));
    info.append(el("div", "site", [p.location, p.dates, p.priceText, p.site].filter(Boolean).join(" · ")));
    const overall = pinnedScore(p, weights);
    if (overall !== null) {
      const score = el("div", "overall");
      score.append(mountains.render(overall, t("overall")), el("span", "overall-num", format.rating(overall)));
      info.append(score);
    }
    info.append(el("div", "saved", t("pinnedSaved", format.date(p.pinnedAt))));
    main.append(info);
    const unpin = pinButton(p);
    li.append(pick, main, unpin);
    list.append(li);
  }
  pinnedPins = pinsFromPinned(pinnedDeals);
  updateMap();
  syncPinButtons();
  // An open comparison follows the same scores and order (changed priorities, an unpinned deal).
  const view = $("compare-view");
  if (!view.hidden) {
    const chosen = pinnedDeals.filter((p) => comparedPins.has(p.id));
    if (chosen.length >= MIN_COMPARE) renderComparison(chosen);
    else view.hidden = true;
  }
}

$("pinned-clear").addEventListener("click", () => void pinnedStore.clear().then(renderPinned));
void renderPinned();

$("clear-deals").addEventListener("click", () => void deals.clear().then(renderDeals));
void renderDeals();

// Pick up weight/theme changes made on the settings page without reopening the panel.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && changes["preferences"]) {
    const before = (changes["preferences"].oldValue as { language?: string } | undefined)?.language ?? "auto";
    const after = (changes["preferences"].newValue as { language?: string } | undefined)?.language ?? "auto";
    if (before !== after) {
      location.reload(); // simplest way to re-render every string in the new language
      return;
    }
    void preferences.load().then((p) => {
      weights = p.weights;
      filters = p.filters;
      if (lastReport) { resultsEl.replaceChildren(); render(lastReport); }
      void renderDeals();
      void renderPinned();
      applyTheme(document.documentElement, p.theme);
    });
  }
});

// --- Map: pins for this page's resorts and the session's top deals; clicking a pin focuses its card.
let pagePins: MapPin[] = [];
let pinnedPins: MapPin[] = [];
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
  const pins = [...pagePins, ...dealPins, ...pinnedPins];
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
        onTileProblem: () => { mapNote.textContent = t("mapTileProblem"); mapNote.hidden = false; },
      });
      mapView.onSelect(focusTarget);
      mapView.setPins([...pagePins, ...dealPins, ...pinnedPins]);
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

const PAUSE_KEY: Readonly<Record<string, string>> = {
  "left-site": "autoLeftSite",
  "left-results": "autoLeftResults",
  "no-listings": "autoNoListings",
  "no-access": "autoNoAccess",
  limit: "autoLimit",
  error: "autoError",
};

function showAutoStatus(status: AutoStatus): void {
  autoStatusEl.className = status.mode === "paused" ? "auto-status paused" : "auto-status";
  autoStatusEl.hidden = !status.enabled;
  if (!status.enabled) return;
  const host = status.host ?? t("hostFallback");
  const text =
    status.mode === "paused" ? t(PAUSE_KEY[status.reason ?? "error"] ?? "autoError", status.reason === "limit" ? AUTO_LIMIT : host)
    : status.mode === "waiting" ? t("autoWaiting")
    : status.mode === "running" ? t("autoRunning")
    : status.mode === "watching" ? t("autoWatching", host, status.used, status.limit)
    : t("autoOn");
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

/** The ticked pinned deals, or every pinned deal when none are ticked. */
const exportScope = (): PinnedDeal[] => (selectedPins.size > 0 ? pinnedDeals.filter((p) => selectedPins.has(p.id)) : pinnedDeals);

function compareMessage(text: string): void {
  const msg = $("compare-msg");
  msg.textContent = text;
  msg.hidden = text === "";
}

$("pinned-compare").addEventListener("click", () => {
  const chosen = pinnedDeals.filter((p) => selectedPins.has(p.id));
  const view = $("compare-view");
  if (chosen.length < MIN_COMPARE || chosen.length > MAX_COMPARE) {
    view.hidden = true;
    compareMessage(t("cmpPickMore"));
    return;
  }
  compareMessage("");
  comparedPins = new Set(chosen.map((p) => p.id));
  renderComparison(chosen);
});

function renderComparison(chosen: readonly PinnedDeal[]): void {
  const view = $("compare-view");
  view.replaceChildren();
  const table = el("table");
  const head = el("tr");
  head.append(el("th"));
  for (const p of chosen) {
    const th = el("th");
    th.scope = "col";
    th.append(dealNameLink(p.name, p.dealUrl, p.pageUrl, "span"));
    head.append(th);
  }
  const thead = el("thead");
  thead.append(head);
  const body = el("tbody");
  const compareText = { pass: (p: PinnedDeal) => (p.liftPass ? liftPassLabel(p.liftPass, tr) : null), money: (v: number, c: string) => format.money(v, c),
    guest: (p: PinnedDeal) => (p.guestRating ? guestRatingLabel(p.guestRating, tr, format) : null) };
  for (const row of buildComparison(chosen, bundledResortFacts(), weights, compareText)) {
    const tr = el("tr", row.differs ? "diff" : undefined);
    const label = el("th", undefined, t(row.labelKey));
    label.scope = "row";
    tr.append(label);
    row.cells.forEach((cell, i) => {
      const td = el("td", [row.best.has(i) ? "best" : "", cell.estimate ? "estimate" : ""].filter(Boolean).join(" ") || undefined);
      if (cell.stars !== undefined) {
        const wrap = el("div", "cell-stars");
        const num = cell.score ? format.rating(cell.stars) : format.number(cell.stars);
        wrap.append(mountains.render(cell.stars, t(row.labelKey)), el("span", "stars-num", `${num}/5`));
        td.append(wrap);
      } else {
        td.append(document.createTextNode(cell.text));
      }
      if (cell.estimate) {
        const tag = el("span", "guess", t("passAiTag"));
        tag.title = t("passEstimateTitle");
        td.append(" ", tag);
      }
      if (row.best.has(i)) td.append(el("span", "best-mark", t("cmpBest")));
      tr.append(td);
    });
    body.append(tr);
  }
  table.append(thead, body);
  const close = el("button", "sm", t("cmpClose"));
  close.type = "button";
  close.addEventListener("click", () => { view.hidden = true; });
  view.append(table, el("p", "hint", t("cmpDiffNote")), close);
  view.hidden = false;
}

$("pinned-copy").addEventListener("click", () => {
  const scope = exportScope();
  if (scope.length === 0) return;
  void navigator.clipboard.writeText(summaryText(scope, weights, tr, (iso) => format.date(iso))).then(() => toast.show(t("copiedSummary")));
});

$("pinned-csv").addEventListener("click", () => {
  const scope = exportScope();
  if (scope.length === 0) return;
  const url = URL.createObjectURL(new Blob([pinsCsv(scope, weights, tr)], { type: "text/csv;charset=utf-8" }));
  const a = el("a");
  a.href = url;
  a.download = "ski-pinned-deals.csv";
  a.click();
  URL.revokeObjectURL(url);
  toast.show(t("toastCsv"));
});
