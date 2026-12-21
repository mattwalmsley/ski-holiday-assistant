import type { ThinkingInfo } from "./models/types";

/**
 * Used only when a model list doesn't report levels (Gemini says only whether a model thinks;
 * OpenAI and DeepSeek say nothing). These are the values the providers document for their
 * thinking/effort request parameter, not facts about any model. A level a model refuses is
 * dropped automatically by the adapter (see postAdaptive), so a wrong guess costs one retry.
 */
export const GENERIC_THINKING_LEVELS: readonly string[] = ["low", "medium", "high"];

/** Settings value that sends no thinking setting at all, leaving the provider's own default. */
export const THINKING_OFF = "off";

/** The levels to offer for a model: what its list reports, else the generic set; none if it doesn't think. */
export function thinkingLevels(info: ThinkingInfo | undefined): readonly string[] {
  if (info?.supported === false) return [];
  return info?.levels && info.levels.length > 0 ? info.levels : GENERIC_THINKING_LEVELS;
}

/**
 * The level to send. A saved choice wins ("off" = none); otherwise the lowest level the model
 * offers, which is the cheapest. Undefined means: send no thinking setting.
 */
export function resolveThinking(choice: string | undefined, info: ThinkingInfo | undefined): string | undefined {
  if (choice === THINKING_OFF) return undefined;
  const levels = thinkingLevels(info);
  if (choice) return choice;
  return levels[0];
}
