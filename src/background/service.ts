import { SchemaCache } from "../schema/cache";
import { assessExtraction, SchemaDiscovery, type SchemaTester } from "../schema/discovery";
import type { SchemaValidator } from "../schema/validator";
import type { ResortDataSource } from "../climate/openMeteo";
import { HolidayAnalyser, type AnalyserOptions, type RetryResult } from "../analysis/analyser";
import type { LlmProvider } from "../llm/provider";
import type { AltitudeEstimator } from "../score/elevation";
import type { ResortFactsProvider } from "../shared/resortFacts";
import type { DebugSink } from "../debug";
import { englishTranslator } from "../i18n/english";
import type { Translator } from "../i18n/translator";
import { SettingsSuggester, type SuggestedSettings } from "../compare/suggest";
import { EMPTY_PROFILE, type TravellerProfile } from "../compare/interests";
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
  /** The translator for the user's current language; read on every run so a changed setting applies at once. */
  readonly translate?: () => Promise<Translator>;
  /** The traveller's switched-on priorities and note, read on every run. */
  readonly profile?: () => Promise<TravellerProfile>;
}

/** Thrown when the page has no priced listings; the panel keys off the type, not the (translated) text. */
export class NoListingsError extends Error {}

export class AnalysisService {
  constructor(private readonly deps: ServiceDeps) {}

  /** Maps the user's note onto selector values. Called only when the user asks; nothing is applied here. */
  async suggestSettings(note: string): Promise<SuggestedSettings> {
    const { settings, debug } = this.deps;
    const tr = await (this.deps.translate?.() ?? Promise.resolve(englishTranslator()));
    const config = await settings.load();
    if (!config) throw new Error(tr.t("errNoConfig"));
    debug.record("suggest-settings", { noteLength: note.length });
    return new SettingsSuggester(this.deps.createLlm(config)).suggest(note);
  }

  /** Rates only the listings a previous analysis could not rate (the panel merges the result into its report). */
  async retry(report: AnalysisReport, indexes: readonly number[]): Promise<RetryResult> {
    const { settings, debug, progress } = this.deps;
    debug.begin("retry failed listings");
    const tr = await (this.deps.translate?.() ?? Promise.resolve(englishTranslator()));
    const config = await settings.load();
    if (!config) throw new Error(tr.t("errNoConfig"));
    progress(tr.t("statusRetrying"));
    const profile = (await this.deps.profile?.()) ?? EMPTY_PROFILE;
    const llm = this.deps.createLlm(config);
    return new HolidayAnalyser(llm, this.deps.climate, progress, tr, profile, this.analyserOptions(llm)).retry(report, indexes);
  }

  async analyse(tabId: number, month: number | null, forceRelearn: boolean): Promise<AnalysisReport> {
    const { settings, cache, gateway, progress, debug } = this.deps;
    debug.begin(`${forceRelearn ? "relearn" : "analyse"} tab ${tabId}`);
    const tr = await (this.deps.translate?.() ?? Promise.resolve(englishTranslator()));
    const config = await settings.load();
    if (!config) throw new Error(tr.t("errNoConfig"));
    debug.record("settings", { provider: config.provider, model: config.model, baseUrl: config.baseUrl ?? null });
    const llm = this.deps.createLlm(config);

    progress(tr.t("progLooking"));
    const sample = await gateway.sample(tabId);
    debug.record("sample", sample);
    if (!sample) throw new NoListingsError(tr.t("errNoListings"));

    const key = SchemaCache.keyFor(sample.host, sample.pathKey);
    const tester: SchemaTester = { test: (schema) => gateway.extract(tabId, schema) };

    let schema = forceRelearn ? null : await cache.load(key);
    if (schema) {
      const check = await gateway.extract(tabId, schema);
      debug.record("cached-schema-check", { key, schema, listings: check.listings.length, diagnostics: check.diagnostics });
      if (assessExtraction(check, sample.cardCount) !== null) {
        progress(tr.t("progRelearning"));
        await cache.forget(key);
        schema = null;
      } else {
        progress(tr.t("progCached"));
      }
    }
    if (!schema) {
      progress(tr.t("progLearning"));
      schema = await new SchemaDiscovery(llm, this.deps.validator, 2, debug).discover(sample, tester);
      await cache.save(key, schema);
    }

    const result = await gateway.extract(tabId, schema);
    debug.record("final-extraction", { listings: result.listings, diagnostics: result.diagnostics });
    progress(tr.t("progFound", result.listings.length));
    const profile = (await this.deps.profile?.()) ?? EMPTY_PROFILE;
    const report = await new HolidayAnalyser(llm, this.deps.climate, progress, tr, profile, this.analyserOptions(llm))
      .analyse(result.listings, month);
    debug.record("snow-scores", report.verdicts.map((v) => ({ index: v.index, snow: v.snow ?? null })));
    return report;
  }

  /** The optional scoring collaborators, only when they were supplied. */
  private analyserOptions(llm: LlmProvider): AnalyserOptions {
    return {
      ...(this.deps.facts ? { facts: this.deps.facts } : {}),
      ...(this.deps.createAltitudeEstimator ? { altitudes: this.deps.createAltitudeEstimator(llm) } : {}),
    };
  }
}
