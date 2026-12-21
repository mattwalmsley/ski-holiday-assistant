import type { StorageAreaLike } from "../settings/repository";
import { DealPagesPreference } from "./dealPages";

/** The opt-in lives in sync storage, like the other preferences, so it survives a reinstall. */
export function dealPagesPreference(): DealPagesPreference {
  const sync: StorageAreaLike = {
    get: (key) => chrome.storage.sync.get(key) as Promise<Record<string, unknown>>,
    set: (items) => chrome.storage.sync.set(items),
    remove: (key) => chrome.storage.sync.remove(key),
  };
  return new DealPagesPreference(sync);
}
