import { enabledInterests, type TravellerProfile } from "../compare/interests";
import { createProvider } from "../llm/factory";
import { DefaultModelProvider } from "../llm/defaultModel";
import { ModelCatalog } from "../llm/models/catalog";
import { OpenRouterPriceSource } from "../llm/models/prices";
import { createModelLister } from "../llm/models/listers";
import type { LlmObserver } from "../llm/provider";
import { OpenMeteoClient } from "../climate/openMeteo";
import { PersistentDebugSink } from "../debug";
import type { PanelRequest, PanelResponse, ProgressMessage } from "../messages";
import { SchemaCache } from "../schema/cache";
import { ChromeKeyValueStore } from "../schema/chromeStore";
import { SchemaValidator } from "../schema/validator";
import { translatorFromPreferences } from "../i18n/chromeLoader";
import { bundledResortFacts } from "../resorts/bundled";
import { LlmAltitudeEstimator } from "../score/elevation";
import { createChromeSettings, sessionArea, sessionKeyValueStore } from "../settings/chrome";
import { UsageLimitError, UsageMeter } from "../llm/usage";
import type { ErrorCode } from "../messages";
import { AnalysisService, BlockedPageError, LearnFailedError, NoListingsError, StaleRunError } from "./service";
import { CompositeSnowSource } from "../snow/composite";
import { createSnowSureSource } from "../snow/chrome";
import { ChromeTabGateway } from "./tabGateway";
import { dealPagesPreference } from "../enrich/chrome";

const fetcher = (url: string, init?: RequestInit): Promise<Response> => fetch(url, init);
const validator = new SchemaValidator();
const debug = new PersistentDebugSink(new ChromeKeyValueStore());

const { settings, preferences } = createChromeSettings();
const translate = (): ReturnType<typeof translatorFromPreferences> => translatorFromPreferences(preferences);

const profile = async (): Promise<TravellerProfile> => {
  const prefs = await preferences.load();
  return { interests: enabledInterests(prefs.weights), note: prefs.note, discipline: prefs.discipline, ability: prefs.ability };
};

const usage = new UsageMeter(sessionArea());

/** Same cache as the settings page, so "Default" resolves without listing models again. */
const modelStore = new ChromeKeyValueStore();
// Prices come live from OpenRouter's public model list (no key sent), cached for a day.
const catalog = new ModelCatalog((config) => createModelLister(config, fetcher), modelStore, Date.now, undefined, new OpenRouterPriceSource(fetcher, modelStore));

/** Every reply goes into the debug report (text clipped and redacted there) and its token counts into the meter. */
const observer: LlmObserver = {
  reply(info) {
    debug.record("llm-reply", info);
    if (info.usage) void usage.recordReported(info.usage);
  },
};

/** The machine-readable cause the panel acts on (open troubleshooting, show the meter, ...). */
function codeOf(err: unknown): ErrorCode | undefined {
  if (err instanceof NoListingsError) return "no-listings";
  if (err instanceof LearnFailedError) return "learn-failed";
  if (err instanceof BlockedPageError) return "blocked";
  if (err instanceof UsageLimitError) return "usage-limit";
  if (err instanceof StaleRunError) return "stale";
  return undefined;
}

const service = new AnalysisService({
  usage,
  profile,
  settings,
  translate,
  cache: new SchemaCache(new ChromeKeyValueStore(), validator),
  gateway: new ChromeTabGateway(translate),
  // Open-Meteo always; SnowSure added only when the user switched it on (Settings > Snow data).
  climate: new CompositeSnowSource(new OpenMeteoClient(fetcher), createSnowSureSource(fetcher, debug)),
  facts: bundledResortFacts(),
  // Off unless the user switched on "Read deal pages" (Settings > Deal pages); details cached for the browser session.
  dealPages: () => dealPagesPreference().enabled(),
  dealPageCache: sessionKeyValueStore(),
  createAltitudeEstimator: (llm) => new LlmAltitudeEstimator(llm),
  validator,
  debug,
  // "Default" (no model saved) becomes the cheapest suitable model the provider lists, decided on first use.
  createLlm: (settings) =>
    new DefaultModelProvider(settings, (config) => catalog.get(config), (resolved) => createProvider(resolved, fetcher, undefined, observer)),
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
    if (message.type === "GET_USAGE" || message.type === "RESET_USAGE") {
      void (message.type === "RESET_USAGE" ? usage.reset() : Promise.resolve())
        .then(() => usage.snapshot())
        .then((snapshot) => sendResponse({ kind: "usage", usage: snapshot }));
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
          const code = codeOf(err);
          sendResponse(code ? { kind: "error", error, code } : { kind: "error", error });
        });
      return true;
    }
    if (message.type !== "ANALYSE" && message.type !== "RELEARN") return false;
    const month = message.type === "ANALYSE" ? message.month : null;
    service
      .analyse(message.tabId, month, message.type === "RELEARN", { readDealPages: message.userStarted === true })
      .then((report) => sendResponse({ kind: "report", report }))
      .catch((err: unknown) => {
        const error = err instanceof Error ? err.message : String(err);
        debug.record("error", { error, stack: err instanceof Error ? err.stack : undefined });
        console.error("[ski-assistant]", err);
        const code = codeOf(err);
        sendResponse(code ? { kind: "error", error, code } : { kind: "error", error });
      });
    return true; // async response
  },
);
