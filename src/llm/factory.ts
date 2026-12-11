import type { ProviderId, Settings } from "../types";
import type { Fetcher } from "../util";
import { AnthropicAdapter, DeepSeekAdapter, GeminiAdapter, OpenAiAdapter, type RetryPolicy } from "./adapters";
import type { LlmProvider } from "./provider";

export const DEFAULT_MODELS: Readonly<Record<ProviderId, string>> = {
  openai: "gpt-4o-mini",
  gemini: "gemini-2.0-flash",
  anthropic: "claude-sonnet-5-5",
  deepseek: "deepseek-flash",
  custom: "",
};

export function createProvider(settings: Settings, fetcher: Fetcher, retry?: RetryPolicy): LlmProvider {
  const config = {
    apiKey: settings.apiKey,
    model: settings.model || DEFAULT_MODELS[settings.provider],
    ...(settings.baseUrl ? { baseUrl: settings.baseUrl } : {}),
  };
  switch (settings.provider) {
    case "openai":
    case "custom":
      return new OpenAiAdapter(config, fetcher, retry);
    case "deepseek":
      return new DeepSeekAdapter(config, fetcher, retry);
    case "gemini":
      return new GeminiAdapter(config, fetcher, retry);
    case "anthropic":
      return new AnthropicAdapter(config, fetcher, retry);
  }
}
