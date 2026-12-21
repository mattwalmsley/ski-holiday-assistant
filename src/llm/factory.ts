import type { Settings } from "../types";
import type { Fetcher } from "../util";
import { AnthropicAdapter, DeepSeekAdapter, GeminiAdapter, OpenAiAdapter, type RetryPolicy } from "./adapters";
import { LlmError, type LlmObserver, type LlmProvider } from "./provider";

/**
 * Builds the adapter for an explicit model. An empty model ("provider default") is resolved
 * before this, from the provider's live model list and prices (see `defaultModel.ts`).
 */
export function createProvider(settings: Settings, fetcher: Fetcher, retry?: RetryPolicy, observer?: LlmObserver): LlmProvider {
  if (!settings.model) throw new LlmError(`No ${settings.provider} model is chosen. Pick one in Settings.`);
  const config = {
    apiKey: settings.apiKey,
    model: settings.model,
    ...(settings.baseUrl ? { baseUrl: settings.baseUrl } : {}),
  };
  switch (settings.provider) {
    case "openai":
    case "custom":
      return new OpenAiAdapter(config, fetcher, retry, observer);
    case "deepseek":
      return new DeepSeekAdapter(config, fetcher, retry, observer);
    case "gemini":
      return new GeminiAdapter(config, fetcher, retry, observer);
    case "anthropic":
      return new AnthropicAdapter(config, fetcher, retry, observer);
  }
}
