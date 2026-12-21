import type { SuggestedSettings } from "./compare/suggest";
import type { RetryResult } from "./analysis/analyser";
import type { UsageSnapshot } from "./llm/usage";
import type { ExtractionResult, ExtractionSchema, PageSample, AnalysisReport } from "./types";
import type { ReadPage } from "./enrich/pageText";

/** background -> content script */
export type ContentRequest =
  | { readonly type: "SAMPLE" }
  | { readonly type: "EXTRACT"; readonly schema: ExtractionSchema }
  /** Watch for more cards appearing (lazy load / infinite scroll); `known` = how many were analysed. */
  | { readonly type: "WATCH"; readonly schema: ExtractionSchema; readonly known: number }
  /** Read deal pages on this page's own origin (opt-in "Read deal pages"); other origins are refused. */
  | { readonly type: "READ_PAGES"; readonly urls: readonly string[] };

export type ContentResponse =
  | { readonly type: "SAMPLE"; readonly sample: PageSample | null }
  | { readonly type: "EXTRACT"; readonly result: ExtractionResult }
  | { readonly type: "WATCH" }
  | { readonly type: "READ_PAGES"; readonly pages: readonly ReadPage[] };

/** content script -> side panel (broadcast): more listing cards appeared on the analysed page. Never triggers AI calls by itself. */
export interface CardsChangedMessage {
  readonly type: "CARDS_CHANGED";
  readonly count: number;
  readonly known: number;
  readonly url: string;
}

/** side panel -> background */
export type PanelRequest =
  /** `userStarted`: the user clicked (not auto-analyse); only such runs may read deal pages. */
  | { readonly type: "ANALYSE"; readonly tabId: number; readonly month: number | null; readonly userStarted?: boolean }
  | { readonly type: "RELEARN"; readonly tabId: number; readonly userStarted?: boolean }
  | { readonly type: "RETRY"; readonly report: AnalysisReport; readonly indexes: readonly number[] }
  | { readonly type: "SUGGEST"; readonly note: string }
  | { readonly type: "GET_DEBUG" }
  | { readonly type: "GET_USAGE" }
  | { readonly type: "RESET_USAGE" };

export type PanelResponse =
  | { readonly kind: "report"; readonly report: AnalysisReport }
  | { readonly kind: "retry"; readonly result: RetryResult }
  | { readonly kind: "suggestion"; readonly suggestion: SuggestedSettings }
  | { readonly kind: "debug"; readonly text: string }
  | { readonly kind: "usage"; readonly usage: UsageSnapshot }
  | { readonly kind: "error"; readonly error: string; /** Machine-readable cause, so the UI needn't match translated text. */ readonly code?: ErrorCode };

export type ErrorCode = "no-listings" | "learn-failed" | "blocked" | "usage-limit" | "stale";

/** background -> side panel (broadcast) */
export interface ProgressMessage {
  readonly type: "PROGRESS";
  readonly text: string;
}
