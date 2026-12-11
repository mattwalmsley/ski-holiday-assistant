import { SearchContextParser } from "../context/searchContext";
import { normaliseUrl } from "../auto/runTracker";
import type { CardsChangedMessage, ErrorCode, PanelRequest, PanelResponse } from "../messages";
import type { UsageSnapshot } from "../llm/usage";

export interface ReliabilityElements {
  readonly usage: HTMLElement;
  readonly usageText: HTMLElement;
  readonly usageReset: HTMLButtonElement;
  readonly nextPage: HTMLButtonElement;
  readonly moreCards: HTMLElement;
  readonly moreCardsText: HTMLElement;
  readonly moreCardsButton: HTMLButtonElement;
  readonly troubleshooting: HTMLDetailsElement;
  readonly downloadReport: HTMLButtonElement;
}

export interface ReliabilityDeps {
  readonly t: (key: string, ...subs: Array<string | number>) => string;
  readonly send: (request: PanelRequest) => Promise<PanelResponse>;
  /** Runs a user-triggered analysis of the tab at `url`. */
  readonly analyse: (tabId: number, url: string) => Promise<void>;
  /** Auto-analyse already follows navigation, so "next page" then only navigates. */
  readonly autoAnalyseOn: () => boolean;
  readonly navigate: (tabId: number, url: string) => Promise<void>;
  /** Resolves when the tab has finished loading `url` (or false on timeout / tab closed). */
  readonly waitForLoad: (tabId: number, url: string) => Promise<boolean>;
  readonly format: (n: number) => string;
}

/**
 * The panel side of Phase 3 reliability: the session's AI usage meter, the explicit "Analyse next page"
 * button, the "more listings loaded" prompt, and pointing at the debug report when learning fails.
 * Kept out of sidepanel.ts so the panel itself only wires it up.
 */
export class ReliabilityPanel {
  private shown: { tabId: number; url: string } | null = null;
  private next: string | null = null;
  private readonly parser = new SearchContextParser();

  constructor(private readonly els: ReliabilityElements, private readonly deps: ReliabilityDeps) {
    els.usageReset.addEventListener("click", () => void this.refreshUsage(true));
    els.nextPage.addEventListener("click", () => void this.goToNextPage());
    els.moreCardsButton.addEventListener("click", () => {
      const shown = this.shown;
      els.moreCards.hidden = true;
      if (shown) void deps.analyse(shown.tabId, shown.url);
    });
  }

  async refreshUsage(reset = false): Promise<void> {
    const response = await this.deps.send({ type: reset ? "RESET_USAGE" : "GET_USAGE" }).catch(() => null);
    if (response?.kind !== "usage") return;
    this.showUsage(response.usage);
  }

  /** After results for `url` are shown. */
  shownResults(tabId: number, url: string): void {
    this.shown = { tabId, url };
    this.els.moreCards.hidden = true;
    this.next = this.parser.nextPageUrl(url);
    this.els.nextPage.hidden = this.next === null;
    void this.refreshUsage();
  }

  /** After a failed run: make the reason actionable instead of just a line of text. */
  failed(code: ErrorCode | undefined): void {
    void this.refreshUsage();
    if (code === "learn-failed") {
      this.els.troubleshooting.open = true;
      this.els.downloadReport.focus();
    }
  }

  /** The page loaded more listings after the analysis (lazy load / infinite scroll). Offer, never auto-spend. */
  cardsChanged(message: CardsChangedMessage): void {
    const shown = this.shown;
    if (!shown || normaliseUrl(message.url) !== normaliseUrl(shown.url) || message.count <= message.known) return;
    this.els.moreCardsText.textContent = this.deps.t("cardsAppeared", message.count - message.known);
    this.els.moreCards.hidden = false;
  }

  private showUsage(usage: UsageSnapshot): void {
    this.els.usage.hidden = false;
    this.els.usage.classList.toggle("full", usage.calls >= usage.limit);
    this.els.usageText.textContent = this.deps.t(
      "usageMeter", usage.calls, usage.limit, this.deps.format(usage.inputTokens + usage.outputTokens),
    );
  }

  /** One explicit click = one more page. Nothing is crawled in the background. */
  private async goToNextPage(): Promise<void> {
    const shown = this.shown;
    const next = this.next;
    if (!shown || !next) return;
    this.els.nextPage.disabled = true;
    try {
      await this.deps.navigate(shown.tabId, next);
      if (this.deps.autoAnalyseOn()) return;
      if (await this.deps.waitForLoad(shown.tabId, next)) await this.deps.analyse(shown.tabId, next);
    } finally {
      this.els.nextPage.disabled = false;
    }
  }
}

/** Resolves true once `tabId` reports status "complete" on `url`, false after `timeoutMs` or if the tab closes. */
export function waitForTabLoad(tabId: number, url: string, timeoutMs = 30000): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (ok: boolean): void => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      clearTimeout(timer);
      resolve(ok);
    };
    const onUpdated = (id: number, info: chrome.tabs.TabChangeInfo, tab: chrome.tabs.Tab): void => {
      if (id === tabId && info.status === "complete" && tab.url && normaliseUrl(tab.url) === normaliseUrl(url)) done(true);
    };
    const onRemoved = (id: number): void => {
      if (id === tabId) done(false);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
  });
}
