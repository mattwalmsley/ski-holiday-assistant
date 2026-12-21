const VALUE_FLOOR = 0.5;
const VALUE_CEIL = 1.5;

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[mid] ?? null) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/** Typical (median) price on one results page. Comparing within a page avoids needing exchange rates. */
export function typicalPrice(prices: ReadonlyArray<number | null>): number | null {
  return median(prices.filter((p): p is number => p !== null && p > 0));
}

/** 1.0 = typical price for the page; cheaper is higher. Clamped to 0.5-1.5. */
export function valueFactor(price: number | null, typical: number | null): number {
  if (price === null || price <= 0 || typical === null) return 1;
  return Math.min(VALUE_CEIL, Math.max(VALUE_FLOOR, typical / price));
}
