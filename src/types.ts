import type { SearchContext } from "./context/searchContext";
import type { PriceTerms } from "./schema/priceTerms";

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
}

export interface ClimateYear {
  readonly year: number;
  readonly snowfallCm: number;
  readonly meanTempC: number;
  readonly daysBelowFreezing: number;
}

export interface ResortClimate {
  readonly resort: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly elevationM: number | null;
  readonly month: number;
  readonly years: readonly ClimateYear[];
  /**
   * How sure we are the coordinates are the real resort. "unverified" places are still pinned (marked as
   * such) but their weather and altitude are left out, because a namesake elsewhere would mislead.
   */
  readonly locationConfidence?: "verified" | "likely" | "unverified";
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
