import { SchemaCache } from "../schema/cache";
import { assessExtraction, SchemaDiscovery, type SchemaTester } from "../schema/discovery";
import { SchemaError, type SchemaValidator } from "../schema/validator";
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
import { PageGuard, type BlockReason } from "../context/pageGuard";
import { EMPTY_SEARCH_CONTEXT } from "../context/searchContext";
import { PriceTermsClassifier } from "../schema/priceTerms";
import { withSiteLiftPass } from "../pass/liftPass";
import { MeteredLlm, UsageLimitError, type UsageMeter } from "../llm/usage";
import { normaliseUrl } from "../auto/runTracker";
import type { KeyValueStore } from "../schema/cache";
import { DealPageEnricher } from "../enrich/dealPages";
import type { ReadPage } from "../enrich/pageText";
import type {
  AnalysisReport, ExtractionResult, ExtractionSchema, Listing, PageSample, ReportNotice, Settings,
} from "../types";

/** How the service talks to a page – a Chrome tab in production, a fake in tests. */
export interface PageGateway {
  sample(tabId: number): Promise<PageSample | null>;
  extract(tabId: number, schema: ExtractionSchema): Promise<ExtractionResult>;
  /** Where the tab is now (null if it is gone). Optional: without it the stale-page check is skipped. */
  currentUrl?(tabId: number): Promise<string | null>;
  /** Asks the page to report listings that appear later (lazy load); optional, failures are ignored. */
  watch?(tabId: number, schema: ExtractionSchema, known: number): Promise<void>;
  /** Reads deal pages from inside the tab (same origin only). Optional: without it deal pages are never read. */
  readPages?(tabId: number, urls: readonly string[]): Promise<readonly ReadPage[]>;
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
  /** Refuses checkout, account and sign-in pages. Defaults to the built-in deny-list. */
  readonly guard?: PageGuard;
  /** Counts and caps AI requests per browser session. */
  readonly usage?: UsageMeter;
  readonly terms?: PriceTermsClassifier;
  /** Whether the user switched on "Read deal pages" (Settings); read on every run. Omitted = off. */
  readonly dealPages?: () => Promise<boolean>;
  /** Session cache for what was read from deal pages; required for reading them. */
  readonly dealPageCache?: KeyValueStore;
}

/** Thrown when the page has no priced listings; the panel keys off the type, not the (translated) text. */
export class NoListingsError extends Error {}
/** The page is a checkout, account or sign-in page: nothing from it may be sent to the AI. */
export class BlockedPageError extends Error {
  constructor(message: string, readonly reason: BlockReason | "password" | "payment") {
    super(message);
  }
}
/** Learning the site's layout failed; the message says why. */
export class LearnFailedError extends Error {}
/** The tab moved to another page while the run was in progress, so its results were dropped. */
export class StaleRunError extends Error {}

/** How many page loads the "re-learned already" memory keeps. */
const MAX_REMEMBERED_LOADS = 50;

export class AnalysisService {
  constructor(private readonly deps: ServiceDeps) {}

  /** Maps the user's note onto selector values. Called only when the user asks; nothing is applied here. */
  async suggestSettings(note: string): Promise<SuggestedSettings> {
    const { settings, debug } = this.deps;
    const tr = await (this.deps.translate?.() ?? Promise.resolve(englishTranslator()));
    const config = await settings.load();
    if (!config) throw new Error(tr.t("errNoConfig"));
    debug.record("suggest-settings", { noteLength: note.length });
    return new SettingsSuggester(this.metered(this.deps.createLlm(config), tr)).suggest(note);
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
    const llm = this.metered(this.deps.createLlm(config), tr);
    return new HolidayAnalyser(llm, this.deps.climate, progress, tr, profile, this.analyserOptions(llm)).retry(report, indexes);
  }

  /** Page loads (tab + load id) on which the layout was already re-learned or learning failed. */
  private readonly learnedOnLoad: string[] = [];

  /** `readDealPages`: the user started this run, so the opt-in deal-page step may run (never on auto-analyse). */
  async analyse(tabId: number, month: number | null, forceRelearn: boolean, run: { readonly readDealPages?: boolean } = {}): Promise<AnalysisReport> {
    const { settings, cache, gateway, progress, debug } = this.deps;
    debug.begin(`${forceRelearn ? "relearn" : "analyse"} tab ${tabId}`);
    const tr = await (this.deps.translate?.() ?? Promise.resolve(englishTranslator()));
    const config = await settings.load();
    if (!config) throw new Error(tr.t("errNoConfig"));
    debug.record("settings", { provider: config.provider, model: config.model, baseUrl: config.baseUrl ?? null });
    const llm = this.metered(this.deps.createLlm(config), tr);
    const startUrl = (await gateway.currentUrl?.(tabId)) ?? null;
    if (startUrl !== null) this.refuseSensitive(this.guard.checkUrl(startUrl), tr);

    progress(tr.t("progLooking"));
    const sample = await gateway.sample(tabId);
    debug.record("sample", sample);
    if (!sample) throw new NoListingsError(tr.t("errNoListings"));
    this.refuseSensitive(this.guard.checkUrl(sample.url) ?? sample.sensitive ?? null, tr);

    const key = SchemaCache.keyFor(sample.host, sample.pathKey);
    const tester: SchemaTester = { test: (schema) => gateway.extract(tabId, schema) };
    const loadKey = sample.loadId ? `${tabId}:${sample.loadId}` : null;

    let schema = forceRelearn ? null : await cache.load(key);
    if (schema) {
      const check = await gateway.extract(tabId, schema);
      debug.record("cached-schema-check", { key, schema, listings: check.listings.length, diagnostics: check.diagnostics });
      const problem = assessExtraction(check, sample.cardCount);
      if (problem !== null) {
        // At most one automatic re-learn per page load, so a page that keeps failing can't keep spending.
        if (loadKey !== null && this.learnedOnLoad.includes(loadKey)) {
          debug.record("relearn-skipped", { reason: "already re-learned on this page load", problem });
          throw new LearnFailedError(tr.t("errRelearnOnce", problem));
        }
        progress(tr.t("progRelearning"));
        await cache.forget(key);
        schema = null;
      } else {
        progress(tr.t("progCached"));
      }
    }
    if (!schema) {
      if (!forceRelearn && loadKey !== null && this.learnedOnLoad.includes(loadKey)) {
        debug.record("relearn-skipped", { reason: "learning already ran on this page load" });
        throw new LearnFailedError(tr.t("errRelearnOnce", tr.t("errLearnAgainHint")));
      }
      progress(tr.t("progLearning"));
      if (loadKey !== null) this.rememberLoad(loadKey);
      try {
        schema = await new SchemaDiscovery(llm, this.deps.validator, 2, debug).discover(sample, tester);
      } catch (err) {
        if (err instanceof SchemaError) throw new LearnFailedError(tr.t("errLearnFailed", err.message));
        throw err;
      }
      await cache.save(key, schema);
    }

    const result = await gateway.extract(tabId, schema);
    debug.record("final-extraction", { listings: result.listings, diagnostics: result.diagnostics });
    await this.ensureSamePage(tabId, startUrl, tr);

    const search = sample.search ?? EMPTY_SEARCH_CONTEXT;
    const extracted = result.listings.map((l) => this.withSearchTerms(l, search, sample.host));
    const extraNotices: ReportNotice[] = [];
    const listings = run.readDealPages ? await this.withDealPages(tabId, extracted, startUrl ?? sample.url, llm, tr, extraNotices) : extracted;
    await this.ensureSamePage(tabId, startUrl, tr);
    const monthFromSearch = month === null && search.month !== null;
    const travelMonth = month ?? search.month;
    debug.record("search-context", { search, travelMonth, monthFromSearch });
    progress(tr.t("progFound", listings.length));
    const profile = (await this.deps.profile?.()) ?? EMPTY_PROFILE;
    const report = await new HolidayAnalyser(llm, this.deps.climate, progress, tr, profile, this.analyserOptions(llm))
      .analyse(listings, travelMonth);
    debug.record("snow-scores", report.verdicts.map((v) => ({ index: v.index, snow: v.snow ?? null })));
    await this.ensureSamePage(tabId, startUrl, tr);
    const watched = schema;
    await gateway.watch?.(tabId, watched, result.diagnostics?.cardsMatched ?? listings.length).catch(() => undefined);
    if (monthFromSearch && search.departureFrom !== null) {
      extraNotices.unshift({ id: "month-from-search", severity: "info", text: tr.t("noteMonthFromSearch", search.departureFrom) });
    }
    if (extraNotices.length === 0) return report;
    return { ...report, notes: [...extraNotices.map((n) => n.text), ...report.notes], notices: [...extraNotices, ...(report.notices ?? [])] };
  }

  /**
   * The opt-in "Read deal pages" step: only when the user switched it on, the tab can read pages and a cache
   * exists. Failures never stop the analysis; they become a notice and the listings stay as extracted.
   */
  private async withDealPages(
    tabId: number, listings: Listing[], pageUrl: string, llm: LlmProvider, tr: Translator, notices: ReportNotice[],
  ): Promise<Listing[]> {
    const { gateway, dealPageCache, debug, progress } = this.deps;
    if (!gateway.readPages || !dealPageCache || !(await this.deps.dealPages?.().catch(() => false))) return listings;
    if (!listings.some((l) => l.detailUrl)) {
      notices.push({ id: "deal-pages-none", severity: "info", text: tr.t("noteDealPagesNoLinks") });
      return listings;
    }
    const readPages = gateway.readPages.bind(gateway);
    const enricher = new DealPageEnricher({
      llm, cache: dealPageCache, guard: this.guard, debug,
      read: (urls) => readPages(tabId, urls),
      progress: (count) => progress(tr.t("progDealPages", count)),
    });
    try {
      const result = await enricher.enrich(listings, pageUrl);
      debug.record("deal-pages", { enriched: result.enriched, fetched: result.fetched, otherSite: result.otherSite, failed: result.failed });
      if (result.enriched > 0) notices.push({ id: "deal-pages", severity: "info", text: tr.t("noteDealPagesRead", result.enriched) });
      if (result.failed > 0) notices.push({ id: "deal-pages-failed", severity: "info", text: tr.t("noteDealPagesFailed", result.failed) });
      if (result.otherSite > 0 && result.enriched === 0) notices.push({ id: "deal-pages-other-site", severity: "info", text: tr.t("noteDealPagesOtherSite") });
      return result.listings;
    } catch (err) {
      if (err instanceof UsageLimitError) throw err;
      const reason = err instanceof Error ? err.message : String(err);
      debug.record("deal-pages-failed", { reason });
      notices.push({ id: "deal-pages-error", severity: "warning", text: tr.t("noteDealPagesError", reason.slice(0, 200)) });
      return listings;
    }
  }

  private get guard(): PageGuard {
    return this.deps.guard ?? new PageGuard();
  }

  private metered(llm: LlmProvider, tr: Translator): LlmProvider {
    const usage = this.deps.usage;
    return usage ? new MeteredLlm(llm, usage, (limit) => tr.t("errUsageLimit", limit)) : llm;
  }

  private refuseSensitive(reason: BlockReason | "password" | "payment" | null, tr: Translator): void {
    if (reason === null) return;
    this.deps.debug.record("blocked-page", { reason });
    throw new BlockedPageError(tr.t("errSensitivePage"), reason);
  }

  /** Drops the run (before more AI calls, and before showing results) if the tab has moved to another page. */
  private async ensureSamePage(tabId: number, startUrl: string | null, tr: Translator): Promise<void> {
    if (startUrl === null || !this.deps.gateway.currentUrl) return;
    const now = await this.deps.gateway.currentUrl(tabId);
    if (now === null || normaliseUrl(now) !== normaliseUrl(startUrl)) {
      this.deps.debug.record("stale-run", { movedAway: true });
      throw new StaleRunError(tr.t("statusStale"));
    }
  }

  /** Fills price terms from the search URL, and the lift pass from the site's standard terms when the card is silent. */
  private withSearchTerms(listing: Listing, search: typeof EMPTY_SEARCH_CONTEXT, host: string): Listing {
    if (!listing.terms) return listing;
    const terms = (this.deps.terms ?? new PriceTermsClassifier()).withSearch(listing.terms, listing.price, search);
    return { ...listing, terms: withSiteLiftPass(terms, host) };
  }

  private rememberLoad(loadKey: string): void {
    this.learnedOnLoad.push(loadKey);
    if (this.learnedOnLoad.length > MAX_REMEMBERED_LOADS) this.learnedOnLoad.shift();
  }

  /** The optional scoring collaborators, only when they were supplied. */
  private analyserOptions(llm: LlmProvider): AnalyserOptions {
    return {
      ...(this.deps.facts ? { facts: this.deps.facts } : {}),
      ...(this.deps.createAltitudeEstimator ? { altitudes: this.deps.createAltitudeEstimator(llm) } : {}),
    };
  }
}
