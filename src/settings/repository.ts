import type { ProviderId, Settings } from "../types";
import { asRecord, asString } from "../util";

/** What one provider remembers: its own key, model choice and base URL (kept for the custom provider only; dropped for others when read or saved). */
export interface ProviderEntry {
  readonly apiKey: string;
  readonly model: string;
  readonly baseUrl?: string;
  /** Thinking level ("" = default); see Settings.thinking. */
  readonly thinking?: string;
}

/**
 * Every provider's settings side by side, so switching provider never shows (or sends) another
 * provider's key. `active` is the provider the extension uses.
 */
export interface ProviderBook {
  readonly active: ProviderId;
  readonly entries: Readonly<Partial<Record<ProviderId, ProviderEntry>>>;
}

export interface SettingsRepository {
  /** The active provider's settings, or null when it has no key yet. */
  load(): Promise<Settings | null>;
  /** Makes `settings.provider` active and stores its entry, keeping the other providers' entries. */
  save(settings: Settings): Promise<void>;
}

/** The slice of chrome.storage.StorageArea we use, so tests can supply an in-memory fake. */
export interface StorageAreaLike {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

const KEY = "settings";
const FORMAT = 2;
export const PROVIDERS: readonly ProviderId[] = ["openai", "gemini", "anthropic", "deepseek", "custom"];

const isProvider = (value: string | null): value is ProviderId => value !== null && PROVIDERS.includes(value as ProviderId);

function parseEntry(value: unknown): ProviderEntry | null {
  const raw = asRecord(value);
  if (!raw) return null;
  const apiKey = asString(raw["apiKey"]) ?? "";
  const model = asString(raw["model"]) ?? "";
  const baseUrl = asString(raw["baseUrl"]) ?? "";
  const thinking = asString(raw["thinking"]) ?? "";
  if (!apiKey && !model && !baseUrl) return null;
  return { apiKey, model, ...(baseUrl ? { baseUrl } : {}), ...(thinking ? { thinking } : {}) };
}

/**
 * Reads the stored value in either format. Format 1 (before 0.4.3) held one key for whichever
 * provider was selected; it becomes that provider's entry, so the key is never lost or moved.
 */
export function parseBook(value: unknown): ProviderBook | null {
  const raw = asRecord(value);
  const active = asString(raw?.["provider"]);
  if (!raw || !isProvider(active)) return null;
  const providers = asRecord(raw["providers"]);
  if (!providers) {
    const legacy = parseEntry(raw);
    return legacy?.apiKey ? { active, entries: { [active]: legacy } } : null;
  }
  const entries: Partial<Record<ProviderId, ProviderEntry>> = {};
  for (const id of PROVIDERS) {
    const entry = parseEntry(providers[id]);
    if (entry) entries[id] = id === "custom" ? entry : withoutBaseUrl(entry);
  }
  return { active, entries };
}

/** The active provider's settings, ready for an adapter; null when it has no key. */
export function activeSettings(book: ProviderBook | null): Settings | null {
  if (!book) return null;
  const entry = book.entries[book.active];
  if (!entry?.apiKey) return null;
  return {
    provider: book.active,
    apiKey: entry.apiKey,
    model: entry.model,
    ...(book.active === "custom" && entry.baseUrl ? { baseUrl: entry.baseUrl } : {}),
    ...(entry.thinking ? { thinking: entry.thinking } : {}),
  };
}

/** Kept for callers that only need the active settings. */
export function parseSettings(value: unknown): Settings | null {
  return activeSettings(parseBook(value));
}

/** A base URL is kept for the custom provider only. */
function withoutBaseUrl(entry: ProviderEntry): ProviderEntry {
  return { apiKey: entry.apiKey, model: entry.model, ...(entry.thinking ? { thinking: entry.thinking } : {}) };
}

function serialise(book: ProviderBook): Record<string, unknown> {
  const providers: Record<string, ProviderEntry> = {};
  for (const id of PROVIDERS) {
    const entry = parseEntry(book.entries[id]);
    if (entry) providers[id] = id === "custom" ? entry : withoutBaseUrl(entry);
  }
  return { format: FORMAT, provider: book.active, providers };
}

/**
 * Settings live in `local` storage (this device only). Optionally they are mirrored to `backup`
 * (chrome.storage.sync, i.e. the user's Chrome account) so they survive removing and re-adding
 * the extension, which wipes local storage. The mirror is opt-in because it stores the API keys
 * in the user's Chrome account; it holds every provider's entry, like local storage.
 */
export class ChromeSettingsRepository implements SettingsRepository {
  constructor(
    private readonly local: StorageAreaLike,
    private readonly backup: StorageAreaLike | null,
    private readonly backupEnabled: () => Promise<boolean>,
  ) {}

  async load(): Promise<Settings | null> {
    return activeSettings(await this.loadBook());
  }

  async loadBook(): Promise<ProviderBook | null> {
    const fromLocal = parseBook((await this.local.get(KEY))[KEY]);
    if (fromLocal) return fromLocal;
    if (!this.backup || !(await this.backupEnabled())) return null;
    const restored = parseBook((await this.backup.get(KEY))[KEY]);
    if (restored) await this.local.set({ [KEY]: serialise(restored) });
    return restored;
  }

  async save(settings: Settings): Promise<void> {
    const current = await this.loadBook();
    const entry: ProviderEntry = {
      apiKey: settings.apiKey, model: settings.model,
      ...(settings.baseUrl ? { baseUrl: settings.baseUrl } : {}), ...(settings.thinking ? { thinking: settings.thinking } : {}),
    };
    await this.saveBook({ active: settings.provider, entries: { ...(current?.entries ?? {}), [settings.provider]: entry } });
  }

  async saveBook(book: ProviderBook): Promise<void> {
    const value = serialise(book);
    await this.local.set({ [KEY]: value });
    if (!this.backup) return;
    if (await this.backupEnabled()) await this.backup.set({ [KEY]: value });
    else await this.backup.remove(KEY);
  }
}
