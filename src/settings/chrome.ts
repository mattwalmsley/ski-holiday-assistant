import { PreferencesRepository } from "./preferences";
import { ChromeSettingsRepository, type StorageAreaLike } from "./repository";

const area = (storage: chrome.storage.StorageArea): StorageAreaLike => ({
  get: (key) => storage.get(key) as Promise<Record<string, unknown>>,
  set: (items) => storage.set(items),
  remove: (key) => storage.remove(key),
});

/**
 * Preferences (theme, backup opt-in) sit in sync storage so the opt-in is still known after a
 * reinstall; the API key stays in local storage unless the user opts in to the account backup.
 */
export const localArea = (): StorageAreaLike => area(chrome.storage.local);
export const sessionArea = (): StorageAreaLike => area(chrome.storage.session);

export function createChromeSettings(): { settings: ChromeSettingsRepository; preferences: PreferencesRepository } {
  const preferences = new PreferencesRepository(area(chrome.storage.sync));
  const settings = new ChromeSettingsRepository(
    area(chrome.storage.local),
    area(chrome.storage.sync),
    async () => (await preferences.load()).backupToAccount,
  );
  return { settings, preferences };
}
