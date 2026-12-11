import type { StorageAreaLike } from "./repository";
import { asRecord, asString } from "../util";

export type ThemePreference = "system" | "light" | "dark";

export interface Preferences {
  readonly theme: ThemePreference;
  /** Mirror settings (including the API key) to the user's Chrome account. Off by default. */
  readonly backupToAccount: boolean;
}

export const DEFAULT_PREFERENCES: Preferences = { theme: "system", backupToAccount: false };
const KEY = "preferences";

/** Non-secret UI preferences; never contains the API key. */
export class PreferencesRepository {
  constructor(private readonly area: StorageAreaLike) {}

  async load(): Promise<Preferences> {
    const raw = asRecord((await this.area.get(KEY))[KEY]);
    const theme = asString(raw?.["theme"]);
    return {
      theme: theme === "light" || theme === "dark" ? theme : "system",
      backupToAccount: raw?.["backupToAccount"] === true,
    };
  }

  async save(prefs: Preferences): Promise<void> {
    await this.area.set({ [KEY]: prefs });
  }
}
