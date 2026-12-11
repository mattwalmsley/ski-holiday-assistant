import type { ProviderId, Settings } from "../types";
import { asRecord, asString } from "../util";

export interface SettingsRepository {
  load(): Promise<Settings | null>;
  save(settings: Settings): Promise<void>;
}

/** The slice of chrome.storage.StorageArea we use, so tests can supply an in-memory fake. */
export interface StorageAreaLike {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

const KEY = "settings";
const PROVIDERS: readonly ProviderId[] = ["openai", "gemini", "anthropic", "deepseek", "custom"];

export function parseSettings(value: unknown): Settings | null {
  const raw = asRecord(value);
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

/**
 * Settings live in `local` storage (this device only). Optionally they are mirrored to `backup`
 * (chrome.storage.sync, i.e. the user's Chrome account) so they survive removing and re-adding
 * the extension, which wipes local storage. The mirror is opt-in because it stores the API key
 * in the user's Chrome account.
 */
export class ChromeSettingsRepository implements SettingsRepository {
  constructor(
    private readonly local: StorageAreaLike,
    private readonly backup: StorageAreaLike | null,
    private readonly backupEnabled: () => Promise<boolean>,
  ) {}

  async load(): Promise<Settings | null> {
    const fromLocal = parseSettings((await this.local.get(KEY))[KEY]);
    if (fromLocal) return fromLocal;
    if (!this.backup || !(await this.backupEnabled())) return null;
    const restored = parseSettings((await this.backup.get(KEY))[KEY]);
    if (restored) await this.local.set({ [KEY]: restored });
    return restored;
  }

  async save(settings: Settings): Promise<void> {
    await this.local.set({ [KEY]: settings });
    if (!this.backup) return;
    if (await this.backupEnabled()) await this.backup.set({ [KEY]: settings });
    else await this.backup.remove(KEY);
  }
}
