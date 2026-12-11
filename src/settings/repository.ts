import type { ProviderId, Settings } from "../types";
import { asRecord, asString } from "../util";

export interface SettingsRepository {
  load(): Promise<Settings | null>;
  save(settings: Settings): Promise<void>;
}

const KEY = "settings";
const PROVIDERS: readonly ProviderId[] = ["openai", "gemini", "anthropic", "deepseek", "custom"];

/** Stores settings in chrome.storage.local (device-only, never synced). */
export class ChromeSettingsRepository implements SettingsRepository {
  async load(): Promise<Settings | null> {
    const stored = await chrome.storage.local.get(KEY);
    const raw = asRecord(stored[KEY]);
    const provider = asString(raw?.["provider"]);
    const apiKey = asString(raw?.["apiKey"]);
    if (!raw || !apiKey || !PROVIDERS.includes(provider as ProviderId)) return null;
    const baseUrl = asString(raw["baseUrl"]);
    return {
      provider: provider as ProviderId,
      apiKey,
      model: asString(raw["model"]) ?? "",
      ...(baseUrl ? { baseUrl } : {}),
    };
  }

  async save(settings: Settings): Promise<void> {
    await chrome.storage.local.set({ [KEY]: settings });
  }
}
