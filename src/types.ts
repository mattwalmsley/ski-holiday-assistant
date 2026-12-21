import type { SearchContext } from "./context/searchContext";
import type { PriceTerms } from "./schema/priceTerms";
import type { LiftPassInfo } from "./pass/liftPass";
import type { GuestRating } from "./reviews/guestRating";

/** A rule for pulling one field out of a listing card. */
export interface FieldRule {
  /** CSS selector relative to the card. Empty string means the card itself. */
  readonly selector: string;
  /** Read this attribute instead of the text content. */
  readonly attribute?: string;
  /** Optional regex; the first capture group (or whole match) is kept. */
  readonly pattern?: string;
}

/** What the LLM learns once per site: how to find cards and their fields. */
export interface ExtractionSchema {
  readonly card: string;
  readonly fields: Readonly<Record<string, FieldRule>>;
}

/** A normalised holiday listing, independent of the source site. */
export interface Listing {
  readonly name: string;
  readonly location: string | null;
  readonly dates: string | null;
  readonly board: string | null;
  readonly priceText: string | null;
  readonly price: number | null;
  readonly currency: string | null;
  readonly extras: Readonly<Record<string, string>>;
  /** Absolute https URL of the listing photo shown on the page, if one was found. Never sent to the AI. */
  readonly imageUrl?: string;
  /** Typed price semantics (per person or total, party size, flights, board, nights); absent on older data. */
  readonly terms?: PriceTerms;
  /** Absolute http(s) URL of this deal's own page on the booking site, when the card links to one. Never sent to the AI. */
  readonly detailUrl?: string;
  /** Details the AI read from the deal's own page (opt-in "Read deal pages"); absent when not read. */
  readonly pageDetails?: DealPageDetails;
  /** Guest review score shown on the results card (read without AI), when there is one. */
  readonly guestRating?: GuestRating;
}

/** What the AI found on a deal's own page. Every field is optional: pages differ and the AI may not know. */
export interface DealPageDetails {
  readonly board?: string;
  /** True / false only when the page says so. */
  readonly liftPassIncluded?: boolean;
  readonly skiInSkiOut?: boolean;
  /** Distance from the accommodation to the nearest lift or piste, in metres, as the page states it. */
  readonly distanceToLiftM?: number;
  readonly transfer?: string;
  readonly room?: string;
  /** What the price includes, in the page's words (at most 8 short items). */
  readonly inclusions?: readonly string[];
  /** Anything else that matters for the comparison (short). */
  readonly notes?: string;
  /** Guest score from the deal page's structured data or reviews section (read without AI). */
  readonly guestRating?: GuestRating;
  /** What guests say, summarised by the user's AI from the reviews on the deal page. */
  readonly reviews?: ReviewSummary;
}

/** Sentiment of one recurring topic in the reviews. */
export type ReviewTone = "good" | "mixed" | "poor";

/** Topics the review summary reports on, when guests mention them. */
export const REVIEW_THEMES = ["slopeAccess", "snow", "food", "cleanliness", "noise", "staff", "rooms", "families", "beginners", "value"] as const;
export type ReviewTheme = (typeof REVIEW_THEMES)[number];

/** The AI's summary of the guest reviews on one deal page. Text fields are short and in the AI's words. */
export interface ReviewSummary {
  /** One sentence, at most ~25 words. */
  readonly summary?: string;
  /** Up to 4 each, short. */
  readonly pros: readonly string[];
  readonly cons: readonly string[];
  readonly themes: Readonly<Partial<Record<ReviewTheme, ReviewTone>>>;
  /** Individual reviews the extension read and sent (counted by the extension, not the AI). */
  readonly reviewsRead: number;
  /** Newest review date seen (YYYY-MM), when the reviews were dated. */
  readonly newest?: string;
}

/** What a schema actually hit on the live page – the key evidence when learning fails. */
export interface ExtractionDiagnostics {
  readonly cardsMatched: number;
  /** For each field: how many cards yielded a non-empty value. */
  readonly fieldHits: Readonly<Record<string, number>>;
}

export interface ExtractionResult {
  readonly diagnostics?: ExtractionDiagnostics;
  readonly listings: readonly Listing[];
  /** Set when the schema could not be applied at all (bad selector, etc.). */
  readonly error?: string;
}

/** A small, token-cheap description of a page, used for schema discovery. */
export interface PageSample {
  readonly url: string;
  readonly host: string;
  readonly pathKey: string;
  readonly cardCount: number;
  readonly sampleHtml: string;
  /** A selector that matched every card the sampler found, offered to the LLM as a starting point. */
  readonly cardHint?: string;
  /** Random id of this document load, so the background can tell a reload from the same page. */
  readonly loadId?: string;
  /** What the user searched for, from the page URL (counts and travel dates only, no birthdates). */
  readonly search?: SearchContext;
  /** Set when the page shows password or payment-card fields: it is never analysed. */
  readonly sensitive?: "password" | "payment";
}

export type ProviderId = "openai" | "gemini" | "anthropic" | "deepseek" | "custom";

export interface Settings {
  readonly provider: ProviderId;
  readonly apiKey: string;
  readonly model: string;
  /** Only used by the "custom" (OpenAI-compatible) provider. */
  readonly baseUrl?: string;
  /**
   * Thinking/effort level to request ("low", "high"... as the provider names them). Empty or absent:
   * the lowest level the model reports, else "low". "off": send no thinking setting (provider default).
   */
  readonly thinking?: string;
}

export interface ClimateYear {
  readonly year: number;
  readonly snowfallCm: number;
  readonly meanTempC: number;
  readonly daysBelowFreezing: number;
  /** Days of the travel month with temperature data (the denominator for the day counts). */
  readonly days: number;
  /** Days whose deepest modelled snow depth reached SNOW_DEPTH_THRESHOLD_M; null when no snow-depth data. */
  readonly daysWithSnowDepth: number | null;
  /**
   * Freezing-level proxy: reference elevation + mean temperature / standard lapse rate (6.5 C/km),
   * averaged over the month. Null when there is no reference elevation.
   */
  readonly meanFreezingLevelM: number | null;
}

/** Where an altitude came from. Only "resort-facts" counts as verified. */
export type ElevationSource = "resort-facts" | "snowsure" | "llm-estimate" | "geocoder" | "unknown";

/** Which service or dataset supplied one input of the snow score ("none" = the input was missing). */
export type SnowInputSource = "open-meteo" | "snowsure" | "resort-facts" | "llm-estimate" | "geocoder" | "none";

/** Current conditions as SnowSure reported them when the analysis ran. Context only: not a score input. */
export interface SnowSureConditions {
  readonly baseDepthCm: number | null;
  readonly last7dCm: number | null;
  readonly forecast14dCm: number | null;
}

/**
 * What SnowSure (snowsure.ai, optional) said about one resort. Kept in the report so the score that used it
 * can be recomputed and its inputs traced. Any field may be null: SnowSure covers some resorts only partly.
 */
export interface SnowSureSnapshot {
  readonly slug: string;
  readonly name: string;
  /** Public page for the resort, linked next to the "Data by SnowSure.com" credit. */
  readonly url: string;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly topM: number | null;
  readonly baseM: number | null;
  /** Mean snowfall in the travel month (cm) from SnowSure's monthly climatology. */
  readonly monthlySnowfallCm: number | null;
  /** Seasons behind that mean, when SnowSure says. */
  readonly monthlySeasons: number | null;
  readonly conditions: SnowSureConditions | null;
  /** Upstream credits SnowSure asks to be shown with its data. */
  readonly credits: readonly string[];
  /** ISO time the data was fetched (or cached). */
  readonly fetchedAt: string;
}

/** How SnowSure contributed to one resort: "off" = disabled or no permission. */
export type SnowSureStatus = "used" | "unknown-resort" | "unavailable" | "off";

/** The altitudes used for one resort, with their provenance. */
export interface ElevationInfo {
  /** Top-station altitude the weather data was downscaled to (falls back to the geocoder's height). */
  readonly referenceM: number | null;
  readonly referenceSource: ElevationSource;
  /** Lowest skiable / village altitude, used for the freezing-level comparison. */
  readonly baseM: number | null;
  readonly baseSource: ElevationSource;
  /** True only when the reference altitude comes from the curated resort-facts dataset. */
  readonly verified: boolean;
}

export interface ResortClimate {
  readonly resort: string;
  readonly latitude: number;
  readonly longitude: number;
  /** Elevation the weather data describes (same as elevation.referenceM when that is known). */
  readonly elevationM: number | null;
  readonly month: number;
  readonly years: readonly ClimateYear[];
  /**
   * How sure we are the coordinates are the real resort. "unverified" places are still pinned (marked as
   * such) but their weather and altitude are left out, because a namesake elsewhere would mislead.
   */
  readonly locationConfidence?: "verified" | "likely" | "unverified";
  /** Set by the analyser once altitudes are resolved. */
  readonly elevation?: ElevationInfo;
  /** SnowSure's data for this resort, when the optional SnowSure source is on and knows it. */
  readonly snowSure?: SnowSureSnapshot;
  /** Absent in reports made before SnowSure support. */
  readonly snowSureStatus?: SnowSureStatus;
}

export interface ListingVerdict {
  readonly index: number;
  readonly snowScore: number;
  readonly confidence: "low" | "medium" | "high";
  readonly reasoning: string;
  readonly valueNotes: string;
  readonly redFlags: readonly string[];
  /** 1-5: how easy it is to reach the slopes (ski-in/out, lifts nearby). Absent if the AI did not say. */
  readonly convenience?: number;
  /** 1-5: how much is included (lift pass, equipment, flights, board). */
  readonly inclusions?: number;
  /** The AI's 1-5 rating for each personal priority the user switched on. */
  readonly interests?: Readonly<Record<string, InterestRating>>;
  /**
   * How snowScore was produced: the deterministic base score, the AI's bounded adjustment and the
   * breakdown behind it. Absent only for reports from older versions. See docs/snow-score.md.
   */
  readonly snow?: SnowAssessment;
  /** Whether the price includes the ski pass (fact or AI judgement) and, if not, the AI's pass estimate. */
  readonly liftPass?: LiftPassInfo;
}


/** One input to the deterministic snow score. Stable shape: the side panel renders it. */
export interface SnowScoreComponent {
  readonly id: "altitude" | "coldDays" | "snowfall" | "snowCover" | "freezingLevel";
  readonly label: string;
  /** The measured input, in `unit`, or null when it could not be measured (component then skipped). */
  readonly value: number | null;
  readonly unit: string;
  /** Nominal weight before renormalisation (all weights sum to 1). */
  readonly weight: number;
  /** Input mapped onto 0..1 (1 = best for snow); null when skipped. */
  readonly normalised: number | null;
  /** Score points this component added above the floor of 1 (sum over components = score - 1). */
  readonly points: number;
  /** One short sentence describing the input, e.g. "Top station 3230 m (verified)". */
  readonly detail: string;
  /** Which source supplied `value`. Absent in reports made before SnowSure support (then Open-Meteo or altitude sources). */
  readonly source?: SnowInputSource;
}

/** Output of the ScoreCalculator: reproducible for the same inputs. */
export interface SnowScoreBreakdown {
  /** Algorithm id; bumped whenever weights or ranges change so stored scores can be told apart. */
  readonly version: string;
  /** 1-10, one decimal place; null when no component could be measured. */
  readonly score: number | null;
  /** Share of the nominal weight that had data (0..1). Low coverage = treat the score with care. */
  readonly coverage: number;
  readonly components: readonly SnowScoreComponent[];
  readonly elevation: ElevationInfo;
  /** Years of history the averages cover. */
  readonly yearsUsed: number;
  /** Deterministic one-line explanation of what drove the score up and down. */
  readonly summary: string;
}

/** The snow score shown to the user, with its provenance. */
export interface SnowAssessment {
  /** "deterministic+llm": base score adjusted within ±maxAdjustment. "llm-only": no data, AI's own figure. */
  readonly method: "deterministic+llm" | "llm-only";
  /** Deterministic base score (1-10), null for "llm-only". */
  readonly baseScore: number | null;
  /** The AI's adjustment after clamping to ±maxAdjustment (0 when it gave none). */
  readonly adjustment: number;
  readonly maxAdjustment: number;
  /** Final score, 1-10, one decimal place. Equals ListingVerdict.snowScore. */
  readonly finalScore: number;
  /** The AI's reason for its adjustment, or "" when none. */
  readonly adjustmentReason: string;
  /** Null for "llm-only". */
  readonly breakdown: SnowScoreBreakdown | null;
}

/** `guess` = little evidence either in the listing or in what the AI knows of the resort. */
export interface InterestRating {
  readonly stars: number;
  readonly evidence: "listing" | "knowledge" | "guess";
}

export interface AnalysisReport {
  readonly summary: string;
  readonly verdicts: readonly ListingVerdict[];
  readonly climate: readonly ResortClimate[];
  readonly listings: readonly Listing[];
  readonly month: number | null;
  /** The notices' text only (kept for simple consumers); `notices` has the structure. */
  readonly notes: readonly string[];
  /** Things worth telling the user that did not stop the analysis: missing weather, a failed batch, and so on. */
  readonly notices?: readonly ReportNotice[];
}

export interface ReportNotice {
  /** Stable within a report, e.g. "no-weather:Auris en Oisans, France"; used to dismiss one. */
  readonly id: string;
  readonly severity: "warning" | "info";
  /** Already in the user's language. */
  readonly text: string;
  /** Page indexes that have no rating because of this problem; a retry can rate just these. */
  readonly retryIndexes?: readonly number[];
}
