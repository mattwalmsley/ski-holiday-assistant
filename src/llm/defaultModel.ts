import type { Settings } from "../types";
import type { ModelChoices } from "./models/catalog";
import { pickDefaultModel } from "./models/prices";
import type { ListerConfig, ModelInfo } from "./models/types";
import { LlmError, type LlmProvider, type LlmRequest } from "./provider";
import { resolveThinking, THINKING_OFF } from "./thinking";

/** Where the model list comes from: the shared, cached ModelCatalog in the extension. */
export type ModelSource = (config: ListerConfig) => Promise<ModelChoices>;

/**
 * The model and thinking level a run uses: the user's choices, with "Default" filled in from the
 * live model list (cheapest priced model; lowest thinking level the model reports).
 */
export async function resolveSettings(settings: Settings, models: ModelSource): Promise<Settings> {
  const needsList = !settings.model || !settings.thinking;
  const listed: readonly ModelInfo[] = needsList
    ? (await models({ provider: settings.provider, apiKey: settings.apiKey, ...(settings.baseUrl ? { baseUrl: settings.baseUrl } : {}) })).models
    : [];
  let model = settings.model;
  if (!model) {
    const pick = pickDefaultModel(listed);
    if (!pick) {
      throw new LlmError(`No ${settings.provider} model is chosen and the provider's model list couldn't be loaded. Choose one in Settings.`);
    }
    model = pick.model.id;
  }
  const info = listed.find((m) => m.id === model)?.thinking;
  const thinking = resolveThinking(settings.thinking, info);
  return { ...settings, model, thinking: thinking ?? THINKING_OFF };
}

/**
 * A provider whose model and thinking level are decided on first use, so "Default" follows the
 * live model list and prices instead of anything written into the code.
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
    this.inner ??= resolveSettings(this.settings, this.models).then((resolved) => this.make(resolved));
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
