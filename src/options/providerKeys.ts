import type { KeyCheckResult, KeyProblem } from "../llm/keyCheck";
import type { ListerConfig, ModelInfo } from "../llm/models/types";
import type { ProviderBook, ProviderEntry } from "../settings/repository";
import type { ProviderId } from "../types";

const EMPTY: ProviderEntry = { apiKey: "", model: "" };

/**
 * The settings page's unsaved copy of every provider's entry. Switching provider stores what is in
 * the form under the provider being left and shows the next provider's own values, so a key typed
 * for one provider is never shown, saved or sent for another.
 */
export class ProviderDrafts {
  private readonly entries = new Map<ProviderId, ProviderEntry>();

  constructor(book: ProviderBook | null) {
    for (const [id, entry] of Object.entries(book?.entries ?? {}) as Array<[ProviderId, ProviderEntry]>) this.entries.set(id, entry);
  }

  get(id: ProviderId): ProviderEntry {
    return this.entries.get(id) ?? EMPTY;
  }

  set(id: ProviderId, entry: ProviderEntry): void {
    const baseUrl = id === "custom" ? entry.baseUrl?.trim() : undefined;
    this.entries.set(id, { apiKey: entry.apiKey.trim(), model: entry.model, ...(baseUrl ? { baseUrl } : {}) });
  }

  toBook(active: ProviderId): ProviderBook {
    return { active, entries: Object.fromEntries(this.entries) };
  }
}

/** What the key field shows. `idle` is the neutral state (no key, or not checked yet). */
export type KeyFieldState =
  | { readonly kind: "idle" }
  | { readonly kind: "checking" }
  | { readonly kind: "ok"; readonly models: number }
  | { readonly kind: "bad"; readonly problem: KeyProblem; readonly status?: number; readonly looksLike?: ProviderId };

export interface KeyStatusView {
  render(state: KeyFieldState): void;
}

export interface KeyCheck {
  check(config: ListerConfig): Promise<KeyCheckResult>;
}

/** setTimeout/clearTimeout, injected so tests can run the debounce by hand. */
export interface Timer {
  set(fn: () => void, ms: number): number;
  clear(id: number): void;
}

export const browserTimer: Timer = {
  set: (fn, ms) => setTimeout(fn, ms) as unknown as number,
  clear: (id) => clearTimeout(id),
};

const signature = (c: ListerConfig): string => `${c.provider}\n${c.baseUrl ?? ""}\n${c.apiKey}`;

/**
 * Runs key checks for the settings page: debounced on typing/paste, immediately on demand, and only
 * ever shows the answer for what is in the form now (a slow reply for an older key is dropped).
 * Results never block saving.
 */
export class KeyFieldController {
  private pending: number | null = null;
  private seq = 0;
  /** In memory only, to skip re-checking an unchanged form on blur; never stored. */
  private lastChecked: string | null = null;

  constructor(
    private readonly checker: KeyCheck,
    private readonly view: KeyStatusView,
    private readonly timer: Timer = browserTimer,
    private readonly delayMs = 600,
    private readonly onValid: (config: ListerConfig, models: readonly ModelInfo[]) => void = () => undefined,
  ) {}

  /** Checks after a short pause; a newer call replaces an older one. */
  schedule(config: ListerConfig): void {
    this.cancelPending();
    if (!config.apiKey.trim()) {
      this.reset();
      return;
    }
    this.pending = this.timer.set(() => {
      this.pending = null;
      void this.checkNow(config, false);
    }, this.delayMs);
  }

  /** Checks now. With `force` false an unchanged form that was already checked is left as shown. */
  async checkNow(config: ListerConfig, force = true): Promise<void> {
    this.cancelPending();
    const sig = signature(config);
    if (!force && sig === this.lastChecked) return;
    const mine = ++this.seq;
    if (!config.apiKey.trim()) {
      this.reset();
      return;
    }
    this.lastChecked = sig;
    this.view.render({ kind: "checking" });
    const result = await this.checker.check(config);
    if (mine !== this.seq) return; // the form changed while we waited
    if (result.ok) {
      this.view.render({ kind: "ok", models: result.models.length });
      this.onValid(config, result.models);
    } else if (result.problem === "empty") {
      this.view.render({ kind: "idle" });
    } else {
      this.view.render({
        kind: "bad",
        problem: result.problem,
        ...(result.status !== undefined ? { status: result.status } : {}),
        ...(result.looksLike ? { looksLike: result.looksLike } : {}),
      });
    }
  }

  /** Back to neutral, e.g. after switching to a provider with no key; drops any reply in flight. */
  reset(): void {
    this.cancelPending();
    this.seq++;
    this.lastChecked = null;
    this.view.render({ kind: "idle" });
  }

  private cancelPending(): void {
    if (this.pending !== null) this.timer.clear(this.pending);
    this.pending = null;
  }
}
