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
}

export interface AnalysisReport {
  readonly summary: string;
  readonly verdicts: readonly ListingVerdict[];
  readonly climate: readonly ResortClimate[];
  readonly listings: readonly Listing[];
  readonly month: number | null;
  readonly notes: readonly string[];
}
