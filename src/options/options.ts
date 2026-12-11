import { CATEGORIES, WEIGHT_LEVELS, type CategoryId, type Weights } from "../compare/ratings";
import { DEFAULT_MODELS } from "../llm/factory";
import { FALLBACK_MODELS, ModelCatalog } from "../llm/models/catalog";
import { createModelLister } from "../llm/models/listers";
import { ChromeKeyValueStore } from "../schema/chromeStore";
import { createChromeSettings } from "../settings/chrome";
import type { ThemePreference } from "../settings/preferences";
import { applyTheme } from "../theme";
import type { ProviderId } from "../types";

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
const tileUrl = $<HTMLInputElement>("tileUrl");
const status = $<HTMLSpanElement>("status");

const DEFAULT_CHOICE = "";
const OTHER_CHOICE = "__other__";
const weightSelects = new Map<CategoryId, HTMLSelectElement>();

function buildWeights(current: Weights): void {
  for (const category of CATEGORIES) {
    const row = document.createElement("label");
    row.className = "weight";
    const text = document.createElement("span");
    text.textContent = category.label;
    const hint = document.createElement("span");
    hint.className = "hint";
    hint.textContent = ` ${category.source}`;
    text.append(document.createElement("br"), hint);
    const select = document.createElement("select");
    for (const level of WEIGHT_LEVELS) select.add(new Option(level.label, String(level.value)));
    select.value = String(current[category.id]);
    weightSelects.set(category.id, select);
    row.append(text, select);
    weightsEl.append(row);
  }
}

function readWeights(): Weights {
  const out: Record<string, number> = {};
  for (const [id, select] of weightSelects) out[id] = Number.parseInt(select.value, 10);
  return out as Weights;
}

/** Fills the dropdown; `selected` is the saved model id ("" = provider default). */
function showModels(ids: ReadonlyArray<{ id: string; label: string }>, selected: string): void {
  modelSelect.replaceChildren();
  const id = provider.value as ProviderId;
  const fallbackDefault = DEFAULT_MODELS[id];
  modelSelect.add(new Option(fallbackDefault ? `Default (${fallbackDefault})` : "Choose a model…", DEFAULT_CHOICE));
  for (const m of ids) modelSelect.add(new Option(m.label === m.id ? m.id : `${m.label} (${m.id})`, m.id));
  modelSelect.add(new Option("Other (type a name)…", OTHER_CHOICE));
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
  modelHint.textContent = "Loading models…";
  if (forceRefresh && id === "custom" && url) {
    // Reaching a custom endpoint needs its host permission; this runs from a click.
    await chrome.permissions.request({ origins: [`${new URL(url).origin}/*`] }).catch(() => false);
  }
  const choices = await catalog.get(
    { provider: id, apiKey: apiKey.value.trim(), ...(id === "custom" && url ? { baseUrl: url } : {}) },
    forceRefresh,
  );
  showModels(choices.models, keep);
  modelHint.textContent =
    choices.source === "fallback"
      ? `Showing a built-in list (${choices.problem ?? "live list unavailable"}). Pick "Other" to type any model.`
      : `${choices.models.length} models from ${id === "custom" ? "your server" : "the provider"}${choices.source === "cache" ? " (cached, ↻ to refresh)" : ""}.`;
}

function syncUi(): void {
  const id = provider.value as ProviderId;
  baseUrlRow.hidden = id !== "custom";
  model.placeholder = DEFAULT_MODELS[id] || "model name";
}

async function init(): Promise<void> {
  const prefs = await preferences.load();
  theme.value = prefs.theme;
  backup.checked = prefs.backupToAccount;
  tileUrl.value = prefs.tileUrl;
  applyTheme(document.documentElement, prefs.theme);
  buildWeights(prefs.weights);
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
        status.textContent = "Permission for that endpoint was denied.";
        return;
      }
    }
    // Preferences first: saving settings reads the backup opt-in.
    await preferences.save({ theme: theme.value as ThemePreference, backupToAccount: backup.checked, weights: readWeights(), tileUrl: tileUrl.value.trim() });
    await repo.save({
      provider: id,
      apiKey: apiKey.value.trim(),
      model: chosenModel(),
      ...(id === "custom" && url ? { baseUrl: url } : {}),
    });
    status.textContent = "Saved ✓";
  })().catch((err: unknown) => {
    status.textContent = err instanceof Error ? err.message : String(err);
  });
});

void init();
