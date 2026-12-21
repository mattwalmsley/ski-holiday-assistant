import type { StorageAreaLike } from "../settings/repository";

const KEY = "snowSure";

/** The SnowSure opt-in, stored on its own key so it never touches the main settings or preferences. Off by default. */
export class SnowSurePreference {
  constructor(private readonly area: StorageAreaLike) {}

  async enabled(): Promise<boolean> {
    const raw = (await this.area.get(KEY))[KEY];
    return typeof raw === "object" && raw !== null && (raw as Record<string, unknown>)["enabled"] === true;
  }

  async setEnabled(enabled: boolean): Promise<void> {
    await this.area.set({ [KEY]: { enabled } });
  }
}

/** On only when the user opted in AND the optional host permission is granted (it can be revoked in chrome://extensions). */
export function snowSureGate(pref: SnowSurePreference, hasPermission: () => Promise<boolean>): () => Promise<boolean> {
  return async () => (await pref.enabled()) && (await hasPermission().catch(() => false));
}
