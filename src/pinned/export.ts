import type { Weights } from "../compare/ratings";
import { scoreText } from "../compare/rank";
import type { Translator } from "../i18n/translator";
import { overallLabel, pinnedScore, type PinnedDeal } from "./pinned";

/** Date part of the ISO timestamp the deal was saved on, e.g. "2026-12-11" (language-neutral for CSV). */
export const savedDay = (iso: string): string => iso.slice(0, 10);

const safeUrl = (url: string): string => {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : "";
  } catch {
    return "";
  }
};

/**
 * Plain text for pasting into a group chat. Every deal line carries when it was saved and a
 * "price may have changed" caveat, because prices move after the snapshot.
 */
export function summaryText(pins: readonly PinnedDeal[], weights: Weights, tr: Translator, formatDate: (iso: string) => string): string {
  const lines = pins.map((p, i) => {
    const bits = [p.name, p.location, p.dates, p.priceText, overallLabel(p, weights)].filter((b): b is string => !!b);
    const link = safeUrl(p.dealUrl ?? p.pageUrl);
    return [`${i + 1}. ${bits.join(" · ")}`, link, tr.t("exportCaveat", formatDate(p.pinnedAt))].filter(Boolean).join("\n   ");
  });
  return [tr.t("exportSummaryTitle"), "", ...lines].join("\n");
}

const COLUMNS = ["name", "location", "dates", "board", "price", "price_value", "currency", "overall_5", "snow_5", "link", "saved", "note"] as const;

/** Neutralises spreadsheet formulas ("=", "+", "-", "@") and quotes fields as RFC 4180 requires. */
export function csvField(value: string): string {
  const guarded = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

/** One row per pin; `saved` and `note` (price may have changed) on every row. Header is English so tools can rely on it. */
export function pinsCsv(pins: readonly PinnedDeal[], weights: Weights, tr: Translator): string {
  const rows = pins.map((p) => {
    const score = pinnedScore(p, weights);
    return [
      p.name, p.location ?? "", p.dates ?? "", p.board ?? "", p.priceText ?? "", p.price === null ? "" : String(p.price), p.currency ?? "",
      score === null ? "" : scoreText(score), p.snowScore === null ? "" : scoreText(p.snowScore / 2),
      safeUrl(p.dealUrl ?? p.pageUrl), savedDay(p.pinnedAt), tr.t("exportCaveatShort"),
    ];
  });
  return [COLUMNS as readonly string[], ...rows].map((r) => r.map(csvField).join(",")).join("\r\n") + "\r\n";
}
