import { createProvider } from "../llm/factory";
import { OpenMeteoClient } from "../climate/openMeteo";
import { PersistentDebugSink } from "../debug";
import type { PanelRequest, PanelResponse, ProgressMessage } from "../messages";
import { SchemaCache } from "../schema/cache";
import { ChromeKeyValueStore } from "../schema/chromeStore";
import { SchemaValidator } from "../schema/validator";
import { EmptyResortFactsProvider, LlmAltitudeEstimator } from "../score/elevation";
import { createChromeSettings } from "../settings/chrome";
import { AnalysisService } from "./service";
import { ChromeTabGateway } from "./tabGateway";

const fetcher = (url: string, init?: RequestInit): Promise<Response> => fetch(url, init);
const validator = new SchemaValidator();
const debug = new PersistentDebugSink(new ChromeKeyValueStore());

const service = new AnalysisService({
  settings: createChromeSettings().settings,
  cache: new SchemaCache(new ChromeKeyValueStore(), validator),
  gateway: new ChromeTabGateway(),
  climate: new OpenMeteoClient(fetcher),
  // TODO(resort-facts): swap in the curated dataset's provider once phase2/resort-facts merges.
  facts: new EmptyResortFactsProvider(),
  createAltitudeEstimator: (llm) => new LlmAltitudeEstimator(llm),
  validator,
  debug,
  createLlm: (settings) => createProvider(settings, fetcher),
  progress: (text: string): void => {
    const message: ProgressMessage = { type: "PROGRESS", text };
    // Side panel may be closed; ignore "no receiver" errors.
    chrome.runtime.sendMessage(message).catch(() => undefined);
  },
});

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

chrome.runtime.onMessage.addListener(
  (message: PanelRequest | ProgressMessage, _sender, sendResponse: (r: PanelResponse) => void) => {
    if (message.type === "GET_DEBUG") {
      const meta = { extensionVersion: chrome.runtime.getManifest().version, generatedAt: new Date().toISOString() };
      void debug.buildReport(meta).then((text) => sendResponse({ kind: "debug", text }));
      return true;
    }
    if (message.type !== "ANALYSE" && message.type !== "RELEARN") return false;
    const month = message.type === "ANALYSE" ? message.month : null;
    service
      .analyse(message.tabId, month, message.type === "RELEARN")
      .then((report) => sendResponse({ kind: "report", report }))
      .catch((err: unknown) => {
        const error = err instanceof Error ? err.message : String(err);
        debug.record("error", { error, stack: err instanceof Error ? err.stack : undefined });
        console.error("[ski-assistant]", err);
        sendResponse({ kind: "error", error });
      });
    return true; // async response
  },
);
