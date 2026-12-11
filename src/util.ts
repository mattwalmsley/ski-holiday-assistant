/** Narrow `unknown` to a plain object without resorting to `any`. */
export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Pull the first JSON object out of an LLM reply (handles ``` fences and chatter). */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = fenced?.[1] ?? text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start === -1 || end <= start) {
    throw new Error("No JSON object found in model reply");
  }
  return JSON.parse(body.slice(start, end + 1)) as unknown;
}

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export const MONTH_NAMES: readonly string[] = [
  "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
];

/** Find a month (1-12) mentioned in free text such as "Sat 13 Mar | 8 days". */
export function inferMonth(text: string): number | null {
  const m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i.exec(text);
  const key = m?.[1]?.toLowerCase();
  if (!key) return null;
  const idx = MONTH_NAMES.indexOf(key);
  return idx === -1 ? null : idx + 1;
}
