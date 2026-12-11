import type { ContentRequest, ContentResponse } from "../messages";
import type { ExtractionResult, ExtractionSchema, PageSample } from "../types";
import type { PageGateway } from "./service";

/** Injects the content script on demand (needs the user to have invoked the extension on this tab). */
export class ChromeTabGateway implements PageGateway {
  async sample(tabId: number): Promise<PageSample | null> {
    const res = await this.send(tabId, { type: "SAMPLE" });
    if (res.type !== "SAMPLE") throw new Error("Unexpected reply from page");
    return res.sample;
  }

  async extract(tabId: number, schema: ExtractionSchema): Promise<ExtractionResult> {
    const res = await this.send(tabId, { type: "EXTRACT", schema });
    if (res.type !== "EXTRACT") throw new Error("Unexpected reply from page");
    return res.result;
  }

  private async send(tabId: number, message: ContentRequest): Promise<ContentResponse> {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      console.error("[ski-assistant] executeScript failed for tab", tabId, err);
      throw new Error(`Couldn't read this tab (${reason}). If it says "Cannot access contents", allow access to the site when asked and try again.`);
    }
    return (await chrome.tabs.sendMessage(tabId, message)) as ContentResponse;
  }
}
