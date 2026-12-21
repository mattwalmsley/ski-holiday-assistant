import type { AnalysisReport } from "../types";
import type { RetryResult } from "./analyser";

/** Every listing index that some notice says is missing a rating, in page order. */
export function retryableIndexes(report: AnalysisReport): number[] {
  const rated = new Set(report.verdicts.map((v) => v.index));
  const all = (report.notices ?? []).flatMap((n) => n.retryIndexes ?? []);
  return [...new Set(all)].filter((i) => !rated.has(i)).sort((a, b) => a - b);
}

/**
 * Folds a retry into the report: new verdicts replace old ones for the same listing, the notices
 * about the listings that were retried are dropped, and whatever failed again is added afresh.
 */
export function mergeRetry(report: AnalysisReport, result: RetryResult): AnalysisReport {
  const attempted = new Set(result.attempted);
  const fresh = new Set(result.verdicts.map((v) => v.index));
  const kept = (report.notices ?? []).filter((n) => !n.retryIndexes?.some((i) => attempted.has(i)));
  const notices = [...kept, ...result.notices];
  return {
    ...report,
    summary: [report.summary, result.summary].filter((s) => s !== "").join(" "),
    verdicts: [...report.verdicts.filter((v) => !fresh.has(v.index)), ...result.verdicts].sort((a, b) => a.index - b.index),
    notices,
    notes: notices.map((n) => n.text),
  };
}
