import type { ExtractionResult, ExtractionSchema, PageSample, AnalysisReport } from "./types";

/** background -> content script */
export type ContentRequest =
  | { readonly type: "SAMPLE" }
  | { readonly type: "EXTRACT"; readonly schema: ExtractionSchema };

export type ContentResponse =
  | { readonly type: "SAMPLE"; readonly sample: PageSample | null }
  | { readonly type: "EXTRACT"; readonly result: ExtractionResult };

/** side panel -> background */
export type PanelRequest =
  | { readonly type: "ANALYSE"; readonly tabId: number; readonly month: number | null }
  | { readonly type: "RELEARN"; readonly tabId: number }
  | { readonly type: "GET_DEBUG" };

export type PanelResponse =
  | { readonly kind: "report"; readonly report: AnalysisReport }
  | { readonly kind: "debug"; readonly text: string }
  | { readonly kind: "error"; readonly error: string; /** Machine-readable cause, so the UI needn't match translated text. */ readonly code?: "no-listings" };

/** background -> side panel (broadcast) */
export interface ProgressMessage {
  readonly type: "PROGRESS";
  readonly text: string;
}
