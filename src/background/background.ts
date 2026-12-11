import { enabledInterests, type TravellerProfile } from "../compare/interests";
import { createProvider } from "../llm/factory";
import { OpenMeteoClient } from "../climate/openMeteo";
import { PersistentDebugSink } from "../debug";
import type { PanelRequest, PanelResponse, ProgressMessage } from "../messages";
import { SchemaCache } from "../schema/cache";
import { ChromeKeyValueStore } from "../schema/chromeStore";
import { SchemaValidator } from "../schema/validator";
import { translatorFromPreferences } from "../i18n/chromeLoader";
import { bundledResortFacts } from "../resorts/bundled";
import { LlmAltitudeEstimator } from "../score/elevation";
import { createChromeSettings } from "../settings/chrome";
import { CompositeSnowSource } from "../snow/composite";
import { createSnowSureSource } from "../snow/chrome";
import { AnalysisService, NoListingsError } from "./service";
import { ChromeTabGateway } from "./tabGateway";

const fetcher = (url: string, init?: RequestInit): Promise<Response> => fetch(url, init);
const validator = new SchemaValidator();
const debug = new PersistentDebugSink(new ChromeKeyValueStore());

const { settings, preferences } = createChromeSettings();
const translate = (): ReturnType<typeof translatorFromPreferences> => translatorFromPreferences(preferences);

const profile = async (): Promise<TravellerProfile> => {
  const prefs = await preferences.load();
  return { interests: enabledInterests(prefs.weights), note: prefs.note, discipline: prefs.discipline, ability: prefs.ability };
};

const service = new AnalysisService({
  profile,
  settings,
  translate,
  cache: new SchemaCache(new ChromeKeyValueStore(), validator),
  gateway: new ChromeTabGateway(translate),
  // Open-Meteo always; SnowSure added only when the user switched it on (Settings > Snow data).
  climate: new CompositeSnowSource(new OpenMeteoClient(fetcher), createSnowSureSource(fetcher, debug)),
  facts: bundledResortFacts(),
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
    if (message.type === "SUGGEST") {
      service
        .suggestSettings(message.note)
        .then((suggestion) => sendResponse({ kind: "suggestion", suggestion }))
        .catch((err: unknown) => sendResponse({ kind: "error", error: err instanceof Error ? err.message : String(err) }));
      return true;
    }
    if (message.type === "RETRY") {
      service
        .retry(message.report, message.indexes)
        .then((result) => sendResponse({ kind: "retry", result }))
        .catch((err: unknown) => {
          const error = err instanceof Error ? err.message : String(err);
          debug.record("error", { error, stack: err instanceof Error ? err.stack : undefined });
          sendResponse({ kind: "error", error });
        });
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
        sendResponse(err instanceof NoListingsError ? { kind: "error", error, code: "no-listings" } : { kind: "error", error });
      });
    return true; // async response
  },
);
