import { asNumber, asRecord, asString, type Fetcher } from "../../util";
import { ModelListError, type ListerConfig, type ModelInfo, type ModelLister, type ModelPrice, type ThinkingInfo } from "./types";

const MAX_PAGES = 5;

async function getJson(fetcher: Fetcher, url: string, headers: Record<string, string>): Promise<Record<string, unknown>> {
  const response = await fetcher(url, { method: "GET", headers });
  if (!response.ok) {
    const hint = response.status === 401 || response.status === 403 ? " (check the API key)" : "";
    throw new ModelListError(`Could not load models (${response.status})${hint}`, response.status);
  }
  const body = asRecord((await response.json()) as unknown);
  if (!body) throw new ModelListError("Could not load models: unexpected response");
  return body;
}

const array = (value: unknown): unknown[] => (Array.isArray(value) ? (value as unknown[]) : []);

/** OpenAI, DeepSeek and any OpenAI-compatible server (Ollama, OpenRouter, LM Studio): GET {base}/models. */
export class OpenAiCompatibleLister implements ModelLister {
  constructor(
    private readonly fetcher: Fetcher,
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly accept: (id: string) => boolean = () => true,
  ) {}

  async list(): Promise<readonly ModelInfo[]> {
    const body = await getJson(this.fetcher, `${this.baseUrl.replace(/\/+$/, "")}/models`, {
      authorization: `Bearer ${this.apiKey}`,
    });
    const models: ModelInfo[] = [];
    for (const item of array(body["data"])) {
      const r = asRecord(item);
      const id = asString(r?.["id"]);
      if (!id || !this.accept(id)) continue;
      const price = routerPrice(r?.["pricing"]);
      // Routers such as OpenRouter say which models take a reasoning setting; OpenAI's own list doesn't.
      const params = r?.["supported_parameters"];
      const thinking: ThinkingInfo | null = Array.isArray(params) ? { supported: params.includes("reasoning"), levels: null } : null;
      models.push({ id, label: asString(r?.["name"]) ?? id, ...(price ? { price } : {}), ...(thinking ? { thinking } : {}) });
    }
    return models.sort((a, b) => a.id.localeCompare(b.id));
  }
}

/**
 * Some OpenAI-compatible routers (OpenRouter) price each model in the list: USD per token, as
 * strings. Turned into USD per 1M tokens; anything unreadable or negative ("-1" = variable) is ignored.
 */
function routerPrice(raw: unknown): ModelPrice | undefined {
  const p = asRecord(raw);
  const perToken = (v: unknown): number | null => {
    const n = typeof v === "string" ? Number(v) : asNumber(v);
    return n !== null && Number.isFinite(n) && n >= 0 ? n * 1_000_000 : null;
  };
  const input = perToken(p?.["prompt"]);
  const output = perToken(p?.["completion"]);
  return input !== null && output !== null ? { input, output, source: "provider" } : undefined;
}

/** OpenAI's list also holds embeddings, speech, image and moderation models that can't answer a prompt. */
export const isOpenAiChatModel = (id: string): boolean =>
  /^(gpt-|o\d|chatgpt-)/.test(id) && !/(embedding|whisper|tts|dall-e|moderation|transcribe|realtime|audio|image|search|instruct)/.test(id);

/**
 * Anthropic's model list reports capabilities, including which effort levels each model accepts:
 * {"effort": {"supported": true, "low": {"supported": true}, ...}}. The levels keep the API's order.
 */
export function anthropicThinking(raw: unknown): ThinkingInfo | null {
  const caps = asRecord(raw);
  if (!caps) return null;
  const effort = asRecord(caps["effort"]);
  const thinking = asRecord(caps["thinking"]);
  const levels = effort
    ? Object.entries(effort).filter(([key, v]) => key !== "supported" && asRecord(v)?.["supported"] === true).map(([key]) => key)
    : null;
  const supported = typeof thinking?.["supported"] === "boolean" ? (thinking["supported"] as boolean)
    : typeof effort?.["supported"] === "boolean" ? (effort["supported"] as boolean) : null;
  return { supported, levels: levels && levels.length > 0 ? levels : null };
}

export class AnthropicLister implements ModelLister {
  constructor(private readonly fetcher: Fetcher, private readonly apiKey: string, private readonly baseUrl = "https://api.anthropic.com/v1") {}

  async list(): Promise<readonly ModelInfo[]> {
    const models: ModelInfo[] = [];
    let after: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const query: string = `limit=100${after ? `&after_id=${encodeURIComponent(after)}` : ""}`;
      const body = await getJson(this.fetcher, `${this.baseUrl.replace(/\/+$/, "")}/models?${query}`, {
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      });
      for (const item of array(body["data"])) {
        const r = asRecord(item);
        const id = asString(r?.["id"]);
        if (!id) continue;
        const thinking = anthropicThinking(r?.["capabilities"]);
        models.push({ id, label: asString(r?.["display_name"]) ?? id, ...(thinking ? { thinking } : {}) });
      }
      after = body["has_more"] === true ? asString(body["last_id"]) : null;
      if (after === null) break;
    }
    return models; // the API returns newest first
  }
}

export class GeminiLister implements ModelLister {
  constructor(private readonly fetcher: Fetcher, private readonly apiKey: string, private readonly baseUrl = "https://generativelanguage.googleapis.com/v1beta") {}

  async list(): Promise<readonly ModelInfo[]> {
    const models: ModelInfo[] = [];
    let token: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const query: string = `pageSize=200${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`;
      const body = await getJson(this.fetcher, `${this.baseUrl.replace(/\/+$/, "")}/models?${query}`, {
        "x-goog-api-key": this.apiKey,
      });
      for (const item of array(body["models"])) {
        const r = asRecord(item);
        const name = asString(r?.["name"]);
        const methods = array(r?.["supportedGenerationMethods"]);
        if (!name || !methods.includes("generateContent")) continue;
        const id = name.replace(/^models\//, "");
        // Gemini's list says whether a model thinks, but not which thinking levels it accepts.
        const thinks = r?.["thinking"];
        const thinking: ThinkingInfo | null = typeof thinks === "boolean" ? { supported: thinks, levels: null } : null;
        models.push({ id, label: asString(r?.["displayName"]) ?? id, ...(thinking ? { thinking } : {}) });
      }
      token = asString(body["nextPageToken"]);
      if (!token) break;
    }
    return models.sort((a, b) => b.id.localeCompare(a.id));
  }
}

/** One lister per provider behind the common interface; `custom` needs a base URL. */
export function createModelLister(config: ListerConfig, fetcher: Fetcher): ModelLister {
  switch (config.provider) {
    case "openai":
      return new OpenAiCompatibleLister(fetcher, "https://api.openai.com/v1", config.apiKey, isOpenAiChatModel);
    case "deepseek":
      return new OpenAiCompatibleLister(fetcher, "https://api.deepseek.com", config.apiKey);
    case "custom":
      if (!config.baseUrl) throw new ModelListError("Enter the base URL first");
      return new OpenAiCompatibleLister(fetcher, config.baseUrl, config.apiKey);
    case "anthropic":
      return new AnthropicLister(fetcher, config.apiKey);
    case "gemini":
      return new GeminiLister(fetcher, config.apiKey);
  }
}
