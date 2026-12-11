import { DEFAULT_WEIGHTS } from "../src/compare/ratings";
import { describe, expect, it } from "vitest";
import { DEFAULT_PREFERENCES, PreferencesRepository } from "../src/settings/preferences";
import { ChromeSettingsRepository, type StorageAreaLike } from "../src/settings/repository";
import type { Settings } from "../src/types";

class MemoryArea implements StorageAreaLike {
  readonly data = new Map<string, unknown>();
  async get(key: string) { return this.data.has(key) ? { [key]: this.data.get(key) } : {}; }
  async set(items: Record<string, unknown>) { for (const [k, v] of Object.entries(items)) this.data.set(k, v); }
  async remove(key: string) { this.data.delete(key); }
}

const settings: Settings = { provider: "gemini", apiKey: "k-123", model: "m" };

describe("ChromeSettingsRepository", () => {
  it("saves to local storage only when backup is off", async () => {
    const local = new MemoryArea(), sync = new MemoryArea();
    const repo = new ChromeSettingsRepository(local, sync, async () => false);
    await repo.save(settings);
    expect(await repo.load()).toEqual(settings);
    expect(sync.data.has("settings")).toBe(false);
  });

  it("restores from the account backup after local storage is wiped (extension removed and re-added)", async () => {
    const local = new MemoryArea(), sync = new MemoryArea();
    await new ChromeSettingsRepository(local, sync, async () => true).save(settings);
    local.data.clear();
    const reloaded = new ChromeSettingsRepository(local, sync, async () => true);
    expect(await reloaded.load()).toEqual(settings);
    expect(local.data.has("settings")).toBe(true);
  });

  it("does not restore from a backup the user has switched off, and deletes it", async () => {
    const local = new MemoryArea(), sync = new MemoryArea();
    await new ChromeSettingsRepository(local, sync, async () => true).save(settings);
    const off = new ChromeSettingsRepository(local, sync, async () => false);
    await off.save(settings);
    expect(sync.data.has("settings")).toBe(false);
    local.data.clear();
    expect(await off.load()).toBeNull();
  });

  it("ignores malformed stored values", async () => {
    const local = new MemoryArea();
    await local.set({ settings: { provider: "nope", apiKey: "x" } });
    expect(await new ChromeSettingsRepository(local, null, async () => false).load()).toBeNull();
  });
});

describe("PreferencesRepository", () => {
  it("defaults to system theme and no backup, and round-trips", async () => {
    const repo = new PreferencesRepository(new MemoryArea());
    expect(await repo.load()).toEqual({ theme: "system", backupToAccount: false, weights: DEFAULT_WEIGHTS, tileUrl: "", language: "auto", note: "" });
    await repo.save({ theme: "dark", backupToAccount: true, weights: DEFAULT_WEIGHTS, tileUrl: "", language: "auto", note: "" });
    expect(await repo.load()).toEqual({ theme: "dark", backupToAccount: true, weights: DEFAULT_WEIGHTS, tileUrl: "", language: "auto", note: "" });
  });

  it("keeps a supported language and ignores an unknown one", async () => {
    const repo = new PreferencesRepository(new MemoryArea());
    await repo.save({ ...DEFAULT_PREFERENCES, language: "de_CH" });
    expect((await repo.load()).language).toBe("de_CH");
    await repo.save({ ...DEFAULT_PREFERENCES, language: "xx_YY" });
    expect((await repo.load()).language).toBe("auto");
  });
});
