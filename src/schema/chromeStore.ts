import type { KeyValueStore } from "./cache";

export class ChromeKeyValueStore implements KeyValueStore {
  async get(key: string): Promise<unknown> {
    return (await chrome.storage.local.get(key))[key] as unknown;
  }
  async set(key: string, value: unknown): Promise<void> {
    await chrome.storage.local.set({ [key]: value });
  }
  async remove(key: string): Promise<void> {
    await chrome.storage.local.remove(key);
  }
}
