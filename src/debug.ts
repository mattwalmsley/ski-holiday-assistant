import type { KeyValueStore } from "./schema/cache";

export interface DebugEvent {
  readonly at: string;
  readonly kind: string;
  readonly data: unknown;
}

/** Where the pipeline reports what it is doing. API keys must never be passed in. */
export interface DebugSink {
  begin(label: string): void;
  record(kind: string, data: unknown): void;
}

export class NullDebugSink implements DebugSink {
  begin(): void {}
  record(): void {}
}

const MAX_STRING = 20000;
const STORE_KEY = "debug:lastRun";

interface StoredRun {
  readonly label: string;
  readonly events: readonly DebugEvent[];
}

/** Keeps the latest run's events, persisted so they survive the service worker being unloaded. */
export class PersistentDebugSink implements DebugSink {
  private label = "";
  private events: DebugEvent[] = [];

  constructor(private readonly store: KeyValueStore, private readonly now: () => Date = () => new Date()) {}

  begin(label: string): void {
    this.label = label;
    this.events = [];
    this.persist();
  }

  record(kind: string, data: unknown): void {
    this.events.push({ at: this.now().toISOString(), kind, data });
    this.persist();
  }

  /** A single JSON document a human (or Claude Code) can read end to end. */
  async buildReport(meta: Readonly<Record<string, unknown>>): Promise<string> {
    const run = this.events.length > 0 ? { label: this.label, events: this.events } : await this.load();
    return JSON.stringify({ meta, ...(run ?? { label: "", events: [] }) }, clipLongStrings, 2);
  }

  private persist(): void {
    const run: StoredRun = { label: this.label, events: this.events };
    void this.store.set(STORE_KEY, JSON.parse(JSON.stringify(run, clipLongStrings)) as unknown).catch(() => undefined);
  }

  private async load(): Promise<StoredRun | null> {
    const raw = await this.store.get(STORE_KEY);
    return raw ? (raw as StoredRun) : null;
  }
}

function clipLongStrings(_key: string, value: unknown): unknown {
  return typeof value === "string" && value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…[clipped]` : value;
}
