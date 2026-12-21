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

/** Why a reply could not be read as JSON; the message is shown to the user, so it says what to do. */
export type JsonProblem = "empty" | "no-json" | "unfinished" | "invalid";

export class JsonReplyError extends Error {
  constructor(message: string, readonly problem: JsonProblem) {
    super(message);
    this.name = "JsonReplyError";
  }
}

/** The first characters of a reply, on one line, for an error message. */
export function replyPreview(text: string, max = 80): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** True when every { and [ outside strings is closed (a cut-off reply is not). */
function balanced(text: string): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") depth--;
  }
  return depth <= 0 && !inString;
}

/** Pull the first JSON object out of an LLM reply (handles ``` fences and chatter). */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = fenced?.[1] ?? text;
  if (body.trim() === "") throw new JsonReplyError("The AI's reply was empty.", "empty");
  const start = body.indexOf("{");
  if (start === -1) {
    throw new JsonReplyError(`No JSON object found in the AI's reply (it began: "${replyPreview(body)}").`, "no-json");
  }
  const end = body.lastIndexOf("}");
  const unfinished = new JsonReplyError(
    "The AI's reply stopped before its JSON was finished (it was probably cut off at the output limit).",
    "unfinished",
  );
  if (end <= start) throw unfinished;
  try {
    return JSON.parse(body.slice(start, end + 1)) as unknown;
  } catch (err) {
    if (!balanced(body.slice(start))) throw unfinished;
    const reason = err instanceof Error ? err.message : String(err);
    throw new JsonReplyError(`The AI's reply was not valid JSON (${reason}).`, "invalid");
  }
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

/** Like Promise.all(items.map(fn)) but with at most `limit` calls in flight; results keep input order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
