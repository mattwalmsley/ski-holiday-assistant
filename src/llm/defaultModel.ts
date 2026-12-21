import type { Settings } from "../types";
import type { ModelChoices } from "./models/catalog";
import { pickDefaultModel } from "./models/pricing";
import type { ListerConfig } from "./models/types";
import { LlmError, type LlmProvider, type LlmRequest } from "./provider";

/** Where the model list comes from: the shared, cached ModelCatalog in the extension. */
export type ModelSource = (config: ListerConfig) => Promise<ModelChoices>;

/** The model to use: the user's choice, or else the cheapest suitable model the provider lists. */
export async function resolveModel(settings: Settings, models: ModelSource): Promise<string> {
  if (settings.model) return settings.model;
  const choices = await models({
    provider: settings.provider,
    apiKey: settings.apiKey,
    ...(settings.baseUrl ? { baseUrl: settings.baseUrl } : {}),
  });
  const pick = pickDefaultModel(settings.provider, choices.models);
  if (!pick) {
    throw new LlmError(`No ${settings.provider} model is chosen and none could be picked from the provider's list. Choose one in Settings.`);
  }
  return pick.model.id;
}

/**
 * A provider whose model is decided on first use, so "Default" follows the live model list and
 * prices instead of a model name written into the code.
 */
export class DefaultModelProvider implements LlmProvider {
  readonly id: string;
  private inner: Promise<LlmProvider> | null = null;

  constructor(
    private readonly settings: Settings,
    private readonly models: ModelSource,
    private readonly make: (settings: Settings) => LlmProvider,
  ) {
    this.id = settings.provider === "custom" ? "openai" : settings.provider;
  }

  async complete(request: LlmRequest): Promise<string> {
    this.inner ??= resolveModel(this.settings, this.models).then((model) => this.make({ ...this.settings, model }));
    let provider: LlmProvider;
    try {
      provider = await this.inner;
    } catch (err) {
      this.inner = null; // a failed lookup shouldn't stick: the next call tries again
      throw err;
    }
    return provider.complete(request);
  }
}
