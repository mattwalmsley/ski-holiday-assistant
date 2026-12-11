import { CATEGORIES } from "../compare/ratings";
import { PrioritiesEditor } from "../ui/priorities";
import { ProfileEditor } from "../ui/profileEditor";
import { DEFAULT_MODELS } from "../llm/factory";
import { FALLBACK_MODELS, ModelCatalog } from "../llm/models/catalog";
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
import { snowSurePreference } from "../snow/chrome";
import { SNOWSURE_PERMISSION } from "../snow/snowSureSource";

const { settings: repo, preferences } = createChromeSettings();
const catalog = new ModelCatalog(
  (config) => createModelLister(config, (url, init) => fetch(url, init)),
  new ChromeKeyValueStore(),
);
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const provider = $<HTMLSelectElement>("provider");
const apiKey = $<HTMLInputElement>("apiKey");
const modelSelect = $<HTMLSelectElement>("modelSelect");
const model = $<HTMLInputElement>("model");
const modelHint = $<HTMLSpanElement>("modelHint");
const baseUrl = $<HTMLInputElement>("baseUrl");
const baseUrlRow = $<HTMLDivElement>("baseUrlRow");
const theme = $<HTMLSelectElement>("theme");
const backup = $<HTMLInputElement>("backup");
const weightsEl = $<HTMLDivElement>("weights");
const prioritiesEl = $<HTMLDivElement>("priorities");
const tileUrl = $<HTMLInputElement>("tileUrl");
const status = $<HTMLSpanElement>("status");
const language = $<HTMLSelectElement>("language");
const snowSure = $<HTMLInputElement>("snowSure");
const snowSureStatus = $<HTMLSpanElement>("snowSureStatus");
const snowSurePref = snowSurePreference();

let tr: Translator = englishTranslator();
const t = (key: string, ...subs: ReadonlyArray<string | number>): string => tr.t(key, ...subs);

const DEFAULT_CHOICE = "";
const OTHER_CHOICE = "__other__";
let coreEditor: PrioritiesEditor;
let profileEditor: ProfileEditor;

/** Fills the dropdown; `selected` is the saved model id ("" = provider default). */
function showModels(ids: ReadonlyArray<{ id: string; label: string }>, selected: string): void {
  modelSelect.replaceChildren();
  const id = provider.value as ProviderId;
  const fallbackDefault = DEFAULT_MODELS[id];
  modelSelect.add(new Option(fallbackDefault ? t("modelDefault", fallbackDefault) : t("modelChoose"), DEFAULT_CHOICE));
  for (const m of ids) modelSelect.add(new Option(m.label === m.id ? m.id : `${m.label} (${m.id})`, m.id));
  modelSelect.add(new Option(t("modelOther"), OTHER_CHOICE));
  const known = selected === "" || ids.some((m) => m.id === selected);
  if (known) {
    modelSelect.value = selected;
    model.hidden = true;
  } else {
    modelSelect.value = OTHER_CHOICE;
    model.value = selected;
    model.hidden = false;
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
    choices.source === "fallback"
      ? t("modelsFallback", choices.problem ?? t("liveUnavailable"))
      : t(own ? (cached ? "modelsFromServerCached" : "modelsFromServer") : cached ? "modelsFromProviderCached" : "modelsFromProvider", choices.models.length);
}

function syncUi(): void {
  const id = provider.value as ProviderId;
  baseUrlRow.hidden = id !== "custom";
  model.placeholder = DEFAULT_MODELS[id] || t("modelPlaceholderFallback");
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
  applyTheme(document.documentElement, prefs.theme);
  coreEditor = new PrioritiesEditor(document, tr, CATEGORIES, { showSource: true, withNote: false });
  profileEditor = new ProfileEditor(document, tr);
  coreEditor.mount(weightsEl, prefs.weights, "");
  profileEditor.mount(prioritiesEl, { preset: prefs.preset, discipline: prefs.discipline, ability: prefs.ability, filters: prefs.filters, weights: prefs.weights, note: prefs.note });
  const saved = await repo.load();
  if (saved) {
    provider.value = saved.provider;
    apiKey.value = saved.apiKey;
    baseUrl.value = saved.baseUrl ?? "";
  }
  syncUi();
  showModels(FALLBACK_MODELS[provider.value as ProviderId].map((m) => ({ id: m, label: m })), saved?.model ?? "");
  await loadModels(false);
}

provider.addEventListener("change", () => {
  syncUi();
  model.value = "";
  showModels([], "");
  void loadModels(false);
});
apiKey.addEventListener("change", () => void loadModels(true));
modelSelect.addEventListener("change", () => {
  model.hidden = modelSelect.value !== OTHER_CHOICE;
  if (!model.hidden) model.focus();
});
$("refreshModels").addEventListener("click", () => void loadModels(true));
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
    await repo.save({
      provider: id,
      apiKey: apiKey.value.trim(),
      model: chosenModel(),
      ...(id === "custom" && url ? { baseUrl: url } : {}),
    });
    status.textContent = t("saved");
  })().catch((err: unknown) => {
    status.textContent = err instanceof Error ? err.message : String(err);
  });
});

void init();
