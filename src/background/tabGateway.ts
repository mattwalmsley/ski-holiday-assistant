import type { ContentRequest, ContentResponse } from "../messages";
import type { ReadPage } from "../enrich/pageText";
import type { ExtractionResult, ExtractionSchema, PageSample } from "../types";
import { englishTranslator } from "../i18n/english";
import type { Translator } from "../i18n/translator";
import type { PageGateway } from "./service";

/** Injects the content script on demand (needs the user to have invoked the extension on this tab). */
export class ChromeTabGateway implements PageGateway {
  constructor(private readonly translate: () => Promise<Translator> = () => Promise.resolve(englishTranslator())) {}

  async sample(tabId: number): Promise<PageSample | null> {
    const res = await this.send(tabId, { type: "SAMPLE" });
    if (res.type !== "SAMPLE") throw new Error((await this.translate()).t("errUnexpectedReply"));
    return res.sample;
  }

  async extract(tabId: number, schema: ExtractionSchema): Promise<ExtractionResult> {
    const res = await this.send(tabId, { type: "EXTRACT", schema });
    if (res.type !== "EXTRACT") throw new Error((await this.translate()).t("errUnexpectedReply"));
    return res.result;
  }

  async currentUrl(tabId: number): Promise<string | null> {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    return tab?.url ?? null;
  }

  /** Starts (or restarts) watching the page for listings added by lazy loading or infinite scroll. */
  async watch(tabId: number, schema: ExtractionSchema, known: number): Promise<void> {
    await this.send(tabId, { type: "WATCH", schema, known });
  }

  /** Reads deal pages from inside the tab, so they load exactly as the site would serve them to the user. */
  async readPages(tabId: number, urls: readonly string[]): Promise<readonly ReadPage[]> {
    const res = await this.send(tabId, { type: "READ_PAGES", urls });
    if (res.type !== "READ_PAGES") throw new Error((await this.translate()).t("errUnexpectedReply"));
    return res.pages;
  }

  private async send(tabId: number, message: ContentRequest): Promise<ContentResponse> {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      console.error("[ski-assistant] executeScript failed for tab", tabId, err);
      throw new Error((await this.translate()).t("errTabRead", reason));
    }
    return (await chrome.tabs.sendMessage(tabId, message)) as ContentResponse;
  }
}
