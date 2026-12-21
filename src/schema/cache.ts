import type { ExtractionSchema } from "../types";
import type { SchemaValidator } from "./validator";

export interface KeyValueStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

/** Learned schemas, keyed by host + normalised path. Re-validated on every read. */
export class SchemaCache {
  constructor(private readonly store: KeyValueStore, private readonly validator: SchemaValidator) {}

  static keyFor(host: string, pathKey: string): string {
    return `schema:${host}${pathKey}`;
  }

  /** Collapse ids/slugs so /holiday/123 and /holiday/456 share a key. */
  static pathKey(pathname: string): string {
    return pathname
      .split("/")
      .filter(Boolean)
      .slice(0, 3)
      .map((seg) => (/\d/.test(seg) ? ":id" : seg.toLowerCase()))
      .reduce((acc, seg) => `${acc}/${seg}`, "") || "/";
  }

  async load(key: string): Promise<ExtractionSchema | null> {
    const raw = await this.store.get(key);
    if (raw === undefined || raw === null) return null;
    try {
      return this.validator.parse(raw);
    } catch {
      await this.store.remove(key);
      return null;
    }
  }

  save(key: string, schema: ExtractionSchema): Promise<void> {
    return this.store.set(key, schema);
  }

  forget(key: string): Promise<void> {
    return this.store.remove(key);
  }
}
