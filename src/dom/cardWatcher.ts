/**
 * Watches an analysed results page for more listing cards (lazy loading, infinite scroll, "show more").
 * It only counts cards with the learned card selector – local DOM work – and reports growth. It never
 * fetches, scrolls or clicks anything, and the AI is only called again if the user (or auto-analyse,
 * within its budget) asks.
 */
export interface Timer {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface WatcherOptions {
  readonly debounceMs: number;
  /** Stop watching after this long, so a forgotten tab doesn't keep an observer forever. */
  readonly maxLifetimeMs: number;
}

export const DEFAULT_WATCHER_OPTIONS: WatcherOptions = { debounceMs: 800, maxLifetimeMs: 30 * 60 * 1000 };

type ObserverFactory = (callback: () => void) => { observe(target: Node, options: MutationObserverInit): void; disconnect(): void };

const browserTimer: Timer = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export class CardWatcher {
  private observer: ReturnType<ObserverFactory> | null = null;
  private pending: unknown = null;
  private expiry: unknown = null;
  private reported: number;

  constructor(
    private readonly root: ParentNode & Node,
    private readonly cardSelector: string,
    known: number,
    private readonly onGrow: (count: number) => void,
    private readonly timer: Timer = browserTimer,
    private readonly options: WatcherOptions = DEFAULT_WATCHER_OPTIONS,
    private readonly createObserver: ObserverFactory = (cb) => new MutationObserver(cb),
  ) {
    this.reported = known;
  }

  start(): void {
    this.stop();
    this.observer = this.createObserver(() => this.schedule());
    this.observer.observe(this.root, { childList: true, subtree: true });
    this.expiry = this.timer.set(() => this.stop(), this.options.maxLifetimeMs);
  }

  stop(): void {
    this.observer?.disconnect();
    this.observer = null;
    if (this.pending !== null) this.timer.clear(this.pending);
    if (this.expiry !== null) this.timer.clear(this.expiry);
    this.pending = this.expiry = null;
  }

  /** Counts now (also called by the debounced observer). */
  check(): void {
    this.pending = null;
    let count: number;
    try {
      count = this.root.querySelectorAll(this.cardSelector).length;
    } catch {
      return this.stop(); // selector no longer valid for this DOM
    }
    if (count > this.reported) {
      this.reported = count;
      this.onGrow(count);
    }
  }

  private schedule(): void {
    if (this.pending !== null) this.timer.clear(this.pending);
    this.pending = this.timer.set(() => this.check(), this.options.debounceMs);
  }
}
