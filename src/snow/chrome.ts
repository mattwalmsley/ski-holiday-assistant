import type { DebugSink } from "../debug";
import { ChromeKeyValueStore } from "../schema/chromeStore";
import type { StorageAreaLike } from "../settings/repository";
import type { Fetcher } from "../util";
import { JsonClient } from "./http";
import { SnowSurePreference, snowSureGate } from "./preference";
import { SNOWSURE_PERMISSION, SnowSureSource } from "./snowSureSource";

/** The opt-in lives in sync storage, like the other preferences, so it survives a reinstall. */
export function snowSurePreference(): SnowSurePreference {
  const sync: StorageAreaLike = {
    get: (key) => chrome.storage.sync.get(key) as Promise<Record<string, unknown>>,
    set: (items) => chrome.storage.sync.set(items),
    remove: (key) => chrome.storage.sync.remove(key),
  };
  return new SnowSurePreference(sync);
}

export const hasSnowSurePermission = (): Promise<boolean> => chrome.permissions.contains({ origins: [SNOWSURE_PERMISSION] });

/**
 * SnowSure wired to Chrome: replies cached in chrome.storage.local, 10 s per attempt, up to 3 attempts
 * (1 s, 2 s backoff with jitter; Retry-After honoured up to 10 s). Fewer and shorter than the AI calls'
 * retries because SnowSure is optional: Open-Meteo carries on without it.
 */
export function createSnowSureSource(fetcher: Fetcher, debug: DebugSink): SnowSureSource {
  return new SnowSureSource({
    client: new JsonClient(fetcher, {
      timeoutMs: 10_000,
      retry: { maxAttempts: 3, baseDelayMs: 1000, jitter: 0.25, maxDelayMs: 10_000, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) },
    }),
    cache: new ChromeKeyValueStore(),
    isEnabled: snowSureGate(snowSurePreference(), hasSnowSurePermission),
    debug,
  });
}
