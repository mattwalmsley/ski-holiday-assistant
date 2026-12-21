import { extractJson } from "../util";
import type { LlmProvider } from "./provider";

export type ModelTestResult =
  | { readonly ok: true; readonly latencyMs: number }
  | { readonly ok: false; readonly latencyMs: number; readonly error: unknown };

/** The smallest request that still exercises what the app needs: a system prompt and a JSON reply. */
export const MODEL_TEST_REQUEST = {
  system: "You are a connectivity check. Reply with a single JSON object and nothing else.",
  user: 'Reply with exactly {"ok": true}',
  json: true,
  maxTokens: 50,
} as const;

/** Sends one tiny request to the chosen model and times it. Costs a few dozen tokens; no page data is sent. */
export async function testModel(llm: LlmProvider, now: () => number = () => Date.now()): Promise<ModelTestResult> {
  const started = now();
  try {
    const reply = extractJson(await llm.complete(MODEL_TEST_REQUEST));
    if (typeof reply !== "object" || reply === null) throw new Error("The model's reply was not a JSON object.");
    return { ok: true, latencyMs: now() - started };
  } catch (error) {
    return { ok: false, latencyMs: now() - started, error };
  }
}
