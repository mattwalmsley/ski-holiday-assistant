import { extractJson, JsonReplyError } from "../util";
import { LlmReplyError, type LlmProvider, type LlmRequest } from "./provider";

/** A problem worth one more try: the reply was cut off, empty, or not readable JSON. Refusals and HTTP errors are not. */
export function repairableProblem(err: unknown): string | null {
  if (err instanceof JsonReplyError) return err.message;
  if (err instanceof LlmReplyError && (err.kind === "truncated" || err.kind === "empty")) return err.message;
  return null;
}

/**
 * The note appended to the original prompt for the second try. It goes at the very end, so the
 * stable start of the prompt stays the same and can still be read from the provider's cache.
 */
export function repairNote(problem: string): string {
  return [
    "",
    `Your previous answer to this could not be used: ${problem}`,
    "Answer again with only the complete JSON object: no prose, no code fences. Keep every text value short so it fits.",
  ].join("\n");
}

/**
 * Asks for JSON and parses it. When the reply is cut off, empty or not valid JSON, asks once more
 * with a short repair note (and twice the token budget if it was cut off). Each try is a separate,
 * metered request. A second failure is thrown with "(also after one retry)" so the user knows.
 */
export async function completeJson(
  llm: LlmProvider, request: LlmRequest, onRetry: (problem: string) => void = () => undefined,
): Promise<unknown> {
  try {
    return extractJson(await llm.complete(request));
  } catch (err) {
    const problem = repairableProblem(err);
    if (problem === null) throw err;
    onRetry(problem);
    const truncated = (err instanceof LlmReplyError && err.kind === "truncated") || (err instanceof JsonReplyError && err.problem === "unfinished");
    const retry: LlmRequest = {
      ...request,
      user: `${request.user}\n${repairNote(problem)}`,
      ...(truncated && request.maxTokens ? { maxTokens: request.maxTokens * 2 } : {}),
    };
    try {
      return extractJson(await llm.complete(retry));
    } catch (second) {
      throw markRetried(second);
    }
  }
}

function markRetried(err: unknown): unknown {
  const suffix = " (also after one retry)";
  if (err instanceof LlmReplyError) return new LlmReplyError(err.message + suffix, err.kind as "truncated" | "blocked" | "empty", err.finishReason, err.partialText);
  if (err instanceof JsonReplyError) return new JsonReplyError(err.message + suffix, err.problem);
  return err;
}
