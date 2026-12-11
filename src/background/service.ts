import { SchemaCache } from "../schema/cache";
import { assessExtraction, SchemaDiscovery, type SchemaTester } from "../schema/discovery";
import type { SchemaValidator } from "../schema/validator";
import type { ResortDataSource } from "../climate/openMeteo";
import { HolidayAnalyser } from "../analysis/analyser";
import type { LlmProvider } from "../llm/provider";
import type { AltitudeEstimator } from "../score/elevation";
import type { ResortFactsProvider } from "../shared/resortFacts";
import type { DebugSink } from "../debug";
import type { SettingsRepository } from "../settings/repository";
import type {
  AnalysisReport, ExtractionResult, ExtractionSchema, PageSample, Settings,
} from "../types";

/** How the service talks to a page – a Chrome tab in production, a fake in tests. */
export interface PageGateway {
  sample(tabId: number): Promise<PageSample | null>;
  extract(tabId: number, schema: ExtractionSchema): Promise<ExtractionResult>;
}

export interface ServiceDeps {
  readonly settings: SettingsRepository;
  readonly cache: SchemaCache;
  readonly gateway: PageGateway;
  readonly climate: ResortDataSource;
  readonly validator: SchemaValidator;
  readonly createLlm: (settings: Settings) => LlmProvider;
  readonly progress: (text: string) => void;
  readonly debug: DebugSink;
  /** Curated resort altitudes; omitted = none known. */
  readonly facts?: ResortFactsProvider;
  /** Fallback altitude guesses for resorts the facts don't know; omitted = no extra LLM call. */
  readonly createAltitudeEstimator?: (llm: LlmProvider) => AltitudeEstimator;
}

export class AnalysisService {
  constructor(private readonly deps: ServiceDeps) {}

  async analyse(tabId: number, month: number | null, forceRelearn: boolean): Promise<AnalysisReport> {
    const { settings, cache, gateway, progress, debug } = this.deps;
    debug.begin(`${forceRelearn ? "relearn" : "analyse"} tab ${tabId}`);
    const config = await settings.load();
    if (!config) throw new Error("Choose an AI provider and add your API key in the extension options first.");
    debug.record("settings", { provider: config.provider, model: config.model, baseUrl: config.baseUrl ?? null });
    const llm = this.deps.createLlm(config);

    progress("Looking for holiday listings on this page…");
    const sample = await gateway.sample(tabId);
    debug.record("sample", sample);
    if (!sample) throw new Error("I couldn't find a list of priced holiday listings on this page.");

    const key = SchemaCache.keyFor(sample.host, sample.pathKey);
    const tester: SchemaTester = { test: (schema) => gateway.extract(tabId, schema) };

    let schema = forceRelearn ? null : await cache.load(key);
    if (schema) {
      const check = await gateway.extract(tabId, schema);
      debug.record("cached-schema-check", { key, schema, listings: check.listings.length, diagnostics: check.diagnostics });
      if (assessExtraction(check, sample.cardCount) !== null) {
        progress("This site's layout has changed – re-learning it…");
        await cache.forget(key);
        schema = null;
      } else {
        progress("Using the layout I learned earlier for this site.");
      }
    }
    if (!schema) {
      progress("Learning how this site is laid out (one-off)…");
      schema = await new SchemaDiscovery(llm, this.deps.validator, 2, debug).discover(sample, tester);
      await cache.save(key, schema);
    }

    const result = await gateway.extract(tabId, schema);
    debug.record("final-extraction", { listings: result.listings, diagnostics: result.diagnostics });
    progress(`Found ${result.listings.length} listings. Checking snow history and analysing…`);
    const report = await new HolidayAnalyser(llm, this.deps.climate, {
      ...(this.deps.facts ? { facts: this.deps.facts } : {}),
      ...(this.deps.createAltitudeEstimator ? { altitudes: this.deps.createAltitudeEstimator(llm) } : {}),
    }).analyse(result.listings, month);
    debug.record("snow-scores", report.verdicts.map((v) => ({ index: v.index, snow: v.snow ?? null })));
    return report;
  }
}
