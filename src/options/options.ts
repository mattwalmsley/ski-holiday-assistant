import { DEFAULT_MODELS } from "../llm/factory";
import { ChromeSettingsRepository } from "../settings/repository";
import type { ProviderId } from "../types";

const repo = new ChromeSettingsRepository();
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const provider = $<HTMLSelectElement>("provider");
const apiKey = $<HTMLInputElement>("apiKey");
const model = $<HTMLInputElement>("model");
const baseUrl = $<HTMLInputElement>("baseUrl");
const baseUrlRow = $<HTMLDivElement>("baseUrlRow");
const status = $<HTMLSpanElement>("status");

function syncUi(): void {
  const id = provider.value as ProviderId;
  baseUrlRow.hidden = id !== "custom";
  model.placeholder = DEFAULT_MODELS[id] || "model name";
}

async function init(): Promise<void> {
  const saved = await repo.load();
  if (saved) {
    provider.value = saved.provider;
    apiKey.value = saved.apiKey;
    model.value = saved.model;
    baseUrl.value = saved.baseUrl ?? "";
  }
  syncUi();
}

provider.addEventListener("change", syncUi);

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
    await repo.save({
      provider: id,
      apiKey: apiKey.value.trim(),
      model: model.value.trim(),
      ...(id === "custom" && url ? { baseUrl: url } : {}),
    });
    status.textContent = "Saved ✓";
  })().catch((err: unknown) => {
    status.textContent = err instanceof Error ? err.message : String(err);
  });
});

void init();
