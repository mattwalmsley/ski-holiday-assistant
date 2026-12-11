import type { StorageAreaLike } from "../settings/repository";
import type { SpendBudget } from "./autoAnalyser";

const KEY = "autoUsed";

/** Counts auto-analyses in session storage: per browser session, survives the panel closing. */
export class SessionBudget implements SpendBudget {
  constructor(private readonly area: StorageAreaLike) {}

  async used(): Promise<number> {
    const n = (await this.area.get(KEY))[KEY];
    return typeof n === "number" && n >= 0 ? n : 0;
  }
  async add(): Promise<void> {
    await this.area.set({ [KEY]: (await this.used()) + 1 });
  }
  async reset(): Promise<void> {
    await this.area.remove(KEY);
  }
}
