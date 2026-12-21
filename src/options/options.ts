import { CATEGORIES } from "../compare/ratings";
import { PrioritiesEditor } from "../ui/priorities";
import { ProfileEditor } from "../ui/profileEditor";
import { createProvider } from "../llm/factory";
import { ModelCatalog } from "../llm/models/catalog";
import { formatPrice, OpenRouterPriceSource, pickDefaultModel } from "../llm/models/prices";
import { resolveThinking, THINKING_OFF, thinkingLevels } from "../llm/thinking";
import type { ModelInfo } from "../llm/models/types";
import { testModel } from "../llm/modelTest";
import { describeModelTestFailure, renderModelTest } from "./modelTestView";
import { createModelLister } from "../llm/models/listers";
import { ChromeKeyValueStore } from "../schema/chromeStore";
import { createChromeSettings } from "../settings/chrome";
import type { ThemePreference } from "../settings/preferences";
import { applyTheme } from "../theme";
import { englishTranslator } from "../i18n/english";
import { translatorFromPreferences } from "../i18n/chromeLoader";
import { localizeDocument } from "../i18n/localize";
import { SUPPORTED_LOCALES } from "../i18n/locales";
import type { Translator } from "../i18n/translator";
import type { ProviderId } from "../types";
import { KeyChecker } from "../llm/keyCheck";
import type { ListerConfig } from "../llm/models/types";
import type { ProviderEntry } from "../settings/repository";
import { DomKeyStatusView } from "../ui/keyStatus";
import { hydrateIcons, iconSvg } from "../ui/icons";
import { KeyFieldController, ProviderDrafts } from "./providerKeys";
import { snowSurePreference } from "../snow/chrome";
import { SNOWSURE_PERMISSION } from "../snow/snowSureSource";
import { dealPagesPreference } from "../enrich/chrome";

const { settings: repo, preferences } = createChromeSettings();
const makeLister = (config: ListerConfig) => createModelLister(config, (url, init) => fetch(url, init));
const store = new ChromeKeyValueStore();
// Same cache keys as the service worker, so both see the same list and prices.
const catalog = new ModelCatalog(makeLister, store, Date.now, undefined, new OpenRouterPriceSource((url, init) => fetch(url, init), store));
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const provider = $<HTMLSelectElement>("provider");
const apiKey = $<HTMLInputElement>("apiKey");
const modelSelect = $<HTMLSelectElement>("modelSelect");
const model = $<HTMLInputElement>("model");
const modelHint = $<HTMLSpanElement>("modelHint");
const modelTestStatus = $<HTMLDivElement>("modelTestStatus");
const testModelButton = $<HTMLButtonElement>("testModel");
const thinkingRow = $<HTMLDivElement>("thinkingRow");
const thinkingSelect = $<HTMLSelectElement>("thinkingSelect");
const thinkingHint = $<HTMLSpanElement>("thinkingHint");
const baseUrl = $<HTMLInputElement>("baseUrl");
const baseUrlRow = $<HTMLDivElement>("baseUrlRow");
const theme = $<HTMLSelectElement>("theme");
const backup = $<HTMLInputElement>("backup");
const weightsEl = $<HTMLDivElement>("weights");
const prioritiesEl = $<HTMLDivElement>("priorities");
const tileUrl = $<HTMLInputElement>("tileUrl");
const status = $<HTMLSpanElement>("status");
const language = $<HTMLSelectElement>("language");
const keyStatus = $<HTMLDivElement>("keyStatus");
const toggleKey = $<HTMLButtonElement>("toggleKey");
const snowSure = $<HTMLInputElement>("snowSure");
const snowSureStatus = $<HTMLSpanElement>("snowSureStatus");
const snowSurePref = snowSurePreference();
const dealPages = $<HTMLInputElement>("dealPages");
const dealPagesStatus = $<HTMLSpanElement>("dealPagesStatus");
const dealPagesPref = dealPagesPreference();

let tr: Translator = englishTranslator();
const t = (key: string, ...subs: ReadonlyArray<string | number>): string => tr.t(key, ...subs);

const DEFAULT_CHOICE = "";
const OTHER_CHOICE = "__other__";
let coreEditor: PrioritiesEditor;
let profileEditor: ProfileEditor;
/** Every provider's unsaved key/model/base URL; `shown` is the provider whose values are in the form. */
let drafts = new ProviderDrafts(null);
let shown: ProviderId = provider.value as ProviderId;
const keyField = new KeyFieldController(
  new KeyChecker(makeLister),
  new DomKeyStatusView(apiKey, keyStatus, (key, ...subs) => t(key, ...subs)),
  undefined,
  700,
  (config, models) => {
    // A successful check already fetched the live model list: show and cache it (never the key).
    if (config.provider !== provider.value || models.length === 0) return;
    void catalog.remember(config, models);
    const keep = chosenModel();
    void catalog.priced(config.provider, models).then((priced) => {
      if (config.provider !== provider.value) return;
      showModels(priced, keep);
      modelHint.textContent = t(config.provider === "custom" ? "modelsFromServer" : "modelsFromProvider", models.length);
    });
  },
);

/** The models in the dropdown now (with prices where known), for picking and testing the default. */
let listed: readonly ModelInfo[] = [];

/** "gemini-helium · $1.50 / $7.50" when a price is known. */
function optionLabel(m: ModelInfo): string {
  const name = m.label === m.id ? m.id : `${m.label} (${m.id})`;
  return m.price ? `${name} · ${formatPrice(m.price)}` : name;
}

/** Fills the dropdown; `selected` is the saved model id ("" = provider default: the cheapest priced model listed). */
function showModels(ids: ReadonlyArray<ModelInfo>, selected: string): void {
  modelSelect.replaceChildren();
  listed = ids;
  const pick = pickDefaultModel(listed);
  const defaultLabel = !pick ? t("modelChoose")
    : pick.basis === "price" && pick.model.price ? t("modelDefaultCheapest", pick.model.id, formatPrice(pick.model.price))
    : t("modelDefault", pick.model.id);
  modelSelect.add(new Option(defaultLabel, DEFAULT_CHOICE));
  for (const m of listed) modelSelect.add(new Option(optionLabel(m), m.id));
  modelSelect.add(new Option(t("modelOther"), OTHER_CHOICE));
  modelSelect.title = listed.some((m) => m.price?.source === "catalog") ? t("modelPricesSource") : "";
  const known = selected === "" || listed.some((m) => m.id === selected);
  if (known) {
    modelSelect.value = selected;
    model.hidden = true;
  } else {
    modelSelect.value = OTHER_CHOICE;
    model.value = selected;
    model.hidden = false;
  }
  showThinking(thinkingSelect.value || savedThinking);
}

/** The saved thinking choice for the provider in the form, until the dropdown has its options. */
let savedThinking = "";

/**
 * Fills the Thinking dropdown for the model in the form: the levels its model list reports
 * (Claude), else the providers' usual levels (Gemini, OpenAI: their lists don't say). Hidden when
 * the list says the model doesn't think.
 */
function showThinking(selected: string): void {
  const info = listed.find((m) => m.id === effectiveModel())?.thinking;
  const levels = thinkingLevels(info);
  thinkingRow.hidden = levels.length === 0;
  thinkingSelect.replaceChildren();
  const lowest = levels[0];
  thinkingSelect.add(new Option(lowest ? t("thinkingDefault", lowest) : t("thinkingProviderDefault"), ""));
  for (const level of levels) thinkingSelect.add(new Option(level, level));
  thinkingSelect.add(new Option(t("thinkingProviderDefault"), THINKING_OFF));
  thinkingSelect.value = [...thinkingSelect.options].some((o) => o.value === selected) ? selected : "";
  thinkingHint.textContent = info?.levels && info.levels.length > 0 ? t("thinkingFromList") : t("thinkingGeneric");
}

/** The model a run would use: the choice, or the default picked from the list. */
function effectiveModel(): string {
  const chosen = chosenModel();
  if (chosen !== "") return chosen;
  return pickDefaultModel(listed)?.model.id ?? "";
}

/** Sends one tiny request to the model in the form (unsaved key included) and shows how it went. */
async function runModelTest(): Promise<void> {
  const config = keyConfig();
  const modelId = effectiveModel();
  // Saved settings without a key are ignored by every run (custom servers included), so a keyless test would mislead.
  if (config.apiKey === "") return renderModelTest(modelTestStatus, "bad", t("modelTestNoKey"));
  if (modelId === "") return renderModelTest(modelTestStatus, "bad", t("modelTestNoModel"));
  const origin = config.provider === "custom" && config.baseUrl ? originOf(config.baseUrl) : null;
  if (origin && !(await chrome.permissions.request({ origins: [origin] }).catch(() => false))) {
    return renderModelTest(modelTestStatus, "bad", t("permDenied"));
  }
  renderModelTest(modelTestStatus, "checking", t("modelTesting", modelId));
  testModelButton.disabled = true;
  try {
    // One quick retry only: this is a check, not a run.
    const thinking = resolveThinking(thinkingSelect.value, listed.find((m) => m.id === modelId)?.thinking);
    const llm = createProvider({ ...config, model: modelId, thinking: thinking ?? THINKING_OFF }, (url, init) => fetch(url, init), {
      maxAttempts: 2, baseDelayMs: 1000, sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    });
    const result = await testModel(llm);
    const seconds = (result.latencyMs / 1000).toFixed(1);
    if (result.ok) renderModelTest(modelTestStatus, "ok", t("modelTestOk", modelId, seconds));
    else renderModelTest(modelTestStatus, "bad", t("modelTestFailed", modelId, describeModelTestFailure(result.error, t)));
  } finally {
    testModelButton.disabled = false;
  }
}

function chosenModel(): string {
  return modelSelect.value === OTHER_CHOICE ? model.value.trim() : modelSelect.value;
}

async function loadModels(forceRefresh: boolean): Promise<void> {
  const keep = chosenModel();
  const id = provider.value as ProviderId;
  const url = baseUrl.value.trim();
  modelHint.textContent = t("modelsLoading");
  if (forceRefresh && id === "custom" && url) {
    // Reaching a custom endpoint needs its host permission; this runs from a click.
    await chrome.permissions.request({ origins: [`${new URL(url).origin}/*`] }).catch(() => false);
  }
  const choices = await catalog.get(
    { provider: id, apiKey: apiKey.value.trim(), ...(id === "custom" && url ? { baseUrl: url } : {}) },
    forceRefresh,
  );
  showModels(choices.models, keep);
  const own = id === "custom";
  const cached = choices.source === "cache";
  modelHint.textContent =
    choices.source === "unavailable"
      ? t("modelsFallback", choices.problem ?? t("liveUnavailable"))
      : t(own ? (cached ? "modelsFromServerCached" : "modelsFromServer") : cached ? "modelsFromProviderCached" : "modelsFromProvider", choices.models.length);
}

function readForm(): ProviderEntry {
  const url = baseUrl.value.trim();
  const thinking = thinkingSelect.value;
  return { apiKey: apiKey.value.trim(), model: chosenModel(), ...(shown === "custom" && url ? { baseUrl: url } : {}), ...(thinking ? { thinking } : {}) };
}

/** What a key check sends: only the provider in the form, with its own key. */
function keyConfig(): ListerConfig {
  const id = provider.value as ProviderId;
  const url = baseUrl.value.trim();
  return { provider: id, apiKey: apiKey.value.trim(), ...(id === "custom" && url ? { baseUrl: url } : {}) };
}

function originOf(url: string): string | null {
  try {
    return `${new URL(url).origin}/*`;
  } catch {
    return null;
  }
}

/**
 * Checks the key. A custom endpoint needs a host permission, which can only be asked for from a
 * click; automatic checks skip such an endpoint until it is granted.
 */
async function checkKey(fromClick: boolean): Promise<void> {
  const config = keyConfig();
  const origin = config.provider === "custom" && config.baseUrl ? originOf(config.baseUrl) : null;
  if (origin) {
    const granted = fromClick
      ? await chrome.permissions.request({ origins: [origin] }).catch(() => false)
      : await chrome.permissions.contains({ origins: [origin] }).catch(() => false);
    if (!granted) {
      if (fromClick) status.textContent = t("permDenied");
      keyField.reset();
      return;
    }
  }
  await keyField.checkNow(config, fromClick);
}

function setKeyVisible(visible: boolean): void {
  apiKey.type = visible ? "text" : "password";
  toggleKey.setAttribute("aria-pressed", String(visible));
  const label = t(visible ? "hideKey" : "showKey");
  toggleKey.setAttribute("aria-label", label);
  toggleKey.title = label;
  toggleKey.replaceChildren(iconSvg(visible ? "visibilityOff" : "visibility"));
}

/** Puts `id`'s own key, model and base URL in the form. */
function showProvider(id: ProviderId): void {
  const entry = drafts.get(id);
  shown = id;
  provider.value = id;
  apiKey.value = entry.apiKey;
  baseUrl.value = entry.baseUrl ?? "";
  model.value = "";
  setKeyVisible(false);
  syncUi();
  savedThinking = entry.thinking ?? "";
  thinkingSelect.value = "";
  showModels([], entry.model);
}

function syncUi(): void {
  const id = provider.value as ProviderId;
  baseUrlRow.hidden = id !== "custom";
  model.placeholder = t("modelPlaceholderFallback");
  modelTestStatus.hidden = true;
}

async function init(): Promise<void> {
  const prefs = await preferences.load();
  tr = await translatorFromPreferences(preferences);
  localizeDocument(document, tr);
  for (const locale of SUPPORTED_LOCALES) language.add(new Option(locale.nativeName, locale.code));
  language.value = prefs.language;
  theme.value = prefs.theme;
  backup.checked = prefs.backupToAccount;
  tileUrl.value = prefs.tileUrl;
  snowSure.checked = (await snowSurePref.enabled()) && (await chrome.permissions.contains({ origins: [SNOWSURE_PERMISSION] }));
  dealPages.checked = await dealPagesPref.enabled();
  applyTheme(document.documentElement, prefs.theme);
  coreEditor = new PrioritiesEditor(document, tr, CATEGORIES, { showSource: true, withNote: false });
  profileEditor = new ProfileEditor(document, tr);
  coreEditor.mount(weightsEl, prefs.weights, "");
  profileEditor.mount(prioritiesEl, { preset: prefs.preset, discipline: prefs.discipline, ability: prefs.ability, filters: prefs.filters, weights: prefs.weights, note: prefs.note });
  hydrateIcons(document);
  const book = await repo.loadBook();
  drafts = new ProviderDrafts(book);
  showProvider(book?.active ?? (provider.value as ProviderId));
  await loadModels(false);
}

provider.addEventListener("change", () => {
  // Keep what was typed for the provider being left, then show the next provider's own values.
  drafts.set(shown, readForm());
  showProvider(provider.value as ProviderId);
  keyField.reset();
  void loadModels(false);
  void checkKey(false);
});
apiKey.addEventListener("input", (event) => {
  // A paste is a whole key: check it shortly. Typing clears the old verdict until the box is left.
  const pasted = event instanceof InputEvent && event.inputType === "insertFromPaste";
  // A custom endpoint may still need its host permission, which only a click can grant: it waits for the blur.
  if (pasted && provider.value !== "custom") keyField.schedule(keyConfig());
  else keyField.reset();
});
apiKey.addEventListener("change", () => void checkKey(false));
baseUrl.addEventListener("change", () => void checkKey(false));
$("checkKey").addEventListener("click", () => void checkKey(true));
toggleKey.addEventListener("click", () => setKeyVisible(apiKey.type === "password"));
modelSelect.addEventListener("change", () => {
  model.hidden = modelSelect.value !== OTHER_CHOICE;
  if (!model.hidden) model.focus();
  showThinking(thinkingSelect.value);
});
model.addEventListener("change", () => showThinking(thinkingSelect.value));
thinkingSelect.addEventListener("change", () => { savedThinking = thinkingSelect.value; });
$("refreshModels").addEventListener("click", () => void loadModels(true));
testModelButton.addEventListener("click", () => {
  runModelTest().catch((err: unknown) => renderModelTest(modelTestStatus, "bad", err instanceof Error ? err.message : String(err)));
});
// Saved at once (not with "Save"): the permission prompt has to come straight from this click.
snowSure.addEventListener("change", () => {
  void (async () => {
    snowSureStatus.textContent = "";
    if (snowSure.checked) {
      const granted = await chrome.permissions.request({ origins: [SNOWSURE_PERMISSION] }).catch(() => false);
      if (!granted) {
        snowSure.checked = false;
        snowSureStatus.textContent = t("snowSurePermDenied");
        return;
      }
    } else {
      await chrome.permissions.remove({ origins: [SNOWSURE_PERMISSION] }).catch(() => false);
    }
    await snowSurePref.setEnabled(snowSure.checked);
    snowSureStatus.textContent = t("saved");
  })().catch((err: unknown) => {
    snowSureStatus.textContent = err instanceof Error ? err.message : String(err);
  });
});
// Saved at once, like the SnowSure switch. No permission prompt: pages are read from the results tab itself.
dealPages.addEventListener("change", () => {
  dealPagesStatus.textContent = "";
  dealPagesPref.setEnabled(dealPages.checked).then(
    () => { dealPagesStatus.textContent = t("saved"); },
    (err: unknown) => { dealPagesStatus.textContent = err instanceof Error ? err.message : String(err); },
  );
});
theme.addEventListener("change", () => applyTheme(document.documentElement, theme.value as ThemePreference));

$("save").addEventListener("click", () => {
  void (async () => {
    const id = provider.value as ProviderId;
    const url = baseUrl.value.trim();
    if (id === "custom" && url) {
      // Custom endpoints need an explicit host permission to be reachable from the extension.
      const origin = `${new URL(url).origin}/*`;
      const granted = await chrome.permissions.request({ origins: [origin] });
      if (!granted) {
        status.textContent = t("permDenied");
        return;
      }
    }
    // Preferences first: saving settings reads the backup opt-in.
    const profile = profileEditor.read();
    await preferences.save({ theme: theme.value as ThemePreference, backupToAccount: backup.checked, weights: { ...coreEditor.readWeights(), ...profile.weights }, note: profile.note, discipline: profile.discipline, ability: profile.ability, preset: profile.preset, filters: profile.filters, tileUrl: tileUrl.value.trim(), language: language.value });
    // Every provider keeps its own entry; the one shown becomes active. A failed key check never blocks this.
    drafts.set(id, readForm());
    await repo.saveBook(drafts.toBook(id));
    status.textContent = t("saved");
  })().catch((err: unknown) => {
    status.textContent = err instanceof Error ? err.message : String(err);
  });
});

void init();
