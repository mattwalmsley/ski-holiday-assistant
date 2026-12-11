import type { PanelRequest, PanelResponse, ProgressMessage } from "../messages";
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

function render(report: AnalysisReport): void {
  if (report.summary) resultsEl.append(el("p", "summary", report.summary));
  for (const note of report.notes) resultsEl.append(el("p", "note", note));

  report.listings.forEach((listing, index) => {
    const verdict = report.verdicts.find((v) => v.index === index);
    const card = el("section", "card");
    const head = el("div", "card-head");
    head.append(el("h3", undefined, listing.name));
    if (verdict) head.append(el("span", `badge s${bucket(verdict.snowScore)}`, `❄ ${verdict.snowScore}/10`));
    card.append(head);
    card.append(el("p", "meta", [listing.location, listing.dates, listing.priceText].filter(Boolean).join(" · ")));
    if (verdict) card.append(...verdictBlocks(verdict));
    const climate = report.climate.find((c) => c.resort === listing.location);
    if (climate) card.append(climateTable(climate));
    resultsEl.append(card);
  });
}

function bucket(score: number): "low" | "mid" | "high" {
  return score >= 7 ? "high" : score >= 4 ? "mid" : "low";
}

function verdictBlocks(v: ListingVerdict): HTMLElement[] {
  const blocks: HTMLElement[] = [
    el("p", undefined, v.reasoning),
    el("p", "value", `Value: ${v.valueNotes}`),
    el("p", "conf", `Confidence: ${v.confidence}`),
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
