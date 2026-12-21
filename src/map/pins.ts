import type { Weights } from "../compare/ratings";
import { overallScore, scoreText } from "../compare/rank";
import type { Deal } from "../deals/deals";
import type { PinnedDeal } from "../pinned/pinned";
import type { AnalysisReport } from "../types";

export type PinKind = "page" | "deal" | "pinned";

/** One place on the map. Several listings in the same resort share a pin. */
export interface MapPin {
  /** Stable id; also names the element a click should focus. */
  readonly id: string;
  readonly kind: PinKind;
  readonly latitude: number;
  readonly longitude: number;
  readonly label: string;
  readonly detail: string;
  /** DOM id of the card / list item this pin points to. */
  readonly targetId: string;
  /** The place could not be confirmed (a namesake elsewhere is possible); drawn hollow with a warning. */
  readonly uncertain?: boolean;
}

export const cardId = (index: number): string => `card-${index}`;
export const dealId = (key: string): string => `deal-${key}`;

const valid = (lat: number | null | undefined, lon: number | null | undefined): lat is number =>
  typeof lat === "number" && typeof lon === "number" && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

/**
 * Pins for the analysed page: one per resort we have coordinates for (the weather lookup already
 * geocoded them). The pin targets the first listing of that resort in `order` (best card first).
 */
export function pinsFromReport(report: AnalysisReport, order: readonly number[]): MapPin[] {
  const pins: MapPin[] = [];
  for (const climate of report.climate) {
    if (!valid(climate.latitude, climate.longitude)) continue;
    const indexes = order.filter((i) => report.listings[i]?.location === climate.resort);
    const first = indexes[0];
    if (first === undefined) continue;
    const count = indexes.length;
    pins.push({
      id: `page:${climate.resort}`,
      kind: "page",
      latitude: climate.latitude,
      longitude: climate.longitude,
      label: climate.resort.split(",")[0]?.trim() || climate.resort,
      detail: `${count} listing${count === 1 ? "" : "s"}${climate.elevationM !== null ? ` · village ~${Math.round(climate.elevationM)} m` : ""}`,
      targetId: cardId(first),
      ...(climate.locationConfidence === "unverified" ? { uncertain: true } : {}),
    });
  }
  return pins;
}

export const pinnedElementId = (id: string): string => `pinned-${id}`;

export function pinsFromPinned(pinned: readonly PinnedDeal[]): MapPin[] {
  const pins: MapPin[] = [];
  for (const p of pinned) {
    if (!valid(p.latitude, p.longitude)) continue;
    pins.push({
      id: `pinned:${p.id}`,
      kind: "pinned",
      latitude: p.latitude,
      longitude: p.longitude as number,
      label: p.name,
      detail: [p.priceText, p.location].filter(Boolean).join(" · "),
      targetId: pinnedElementId(p.id),
      ...(p.locationUnverified ? { uncertain: true } : {}),
    });
  }
  return pins;
}

/** Stable key for a deal, shared by the list item id and its pin. */
export const dealKey = (d: Deal): string => `${d.site}|${d.name}|${d.dates ?? ""}|${d.priceText ?? ""}`.replace(/[^\w|]+/g, "_");

export function pinsFromDeals(deals: readonly Deal[], weights: Weights): MapPin[] {
  const pins: MapPin[] = [];
  for (const d of deals) {
    if (!valid(d.latitude, d.longitude)) continue;
    const score = overallScore(d, weights);
    pins.push({
      id: `deal:${dealKey(d)}`,
      kind: "deal",
      latitude: d.latitude,
      longitude: d.longitude as number,
      label: d.name,
      detail: [d.priceText, score === null ? null : `${scoreText(score)}/5`].filter(Boolean).join(" · "),
      targetId: dealId(dealKey(d)),
      ...(d.locationUnverified ? { uncertain: true } : {}),
    });
  }
  return pins;
}
