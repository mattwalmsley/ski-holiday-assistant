import { ALL_CATEGORIES } from "../compare/ratings";
import type { ResortFacts, ResortFactsProvider } from "../shared/resortFacts";
import type { PinnedDeal } from "./pinned";

export const MIN_COMPARE = 2;
export const MAX_COMPARE = 4;

export interface Cell {
  readonly text: string;
  /** Present for rating rows, so the UI can draw mountains. */
  readonly stars?: number;
}

export interface Row {
  readonly id: string;
  /** Locale key for the row heading. */
  readonly labelKey: string;
  readonly cells: readonly Cell[];
  /** Column indexes that are best in this row (empty when nothing is comparable or all are equal). */
  readonly best: ReadonlySet<number>;
  /** The deals differ in this row. */
  readonly differs: boolean;
}

const DASH = "–";

/** Indexes holding the best value, or none when fewer than two have a value or all are equal. */
function bestOf(values: readonly (number | null)[], higherIsBetter: boolean): Set<number> {
  const known = values.flatMap((v, i) => (v === null ? [] : [{ v, i }]));
  if (known.length < 2 || known.every((k) => k.v === known[0]?.v)) return new Set();
  const target = (higherIsBetter ? Math.max : Math.min)(...known.map((k) => k.v));
  return new Set(known.filter((k) => k.v === target).map((k) => k.i));
}

const differs = (texts: readonly string[]): boolean => new Set(texts).size > 1;

/**
 * Rows for 2-4 pinned deals: ratings, price, dates, board and resort facts. Differences are flagged and
 * the best value per row marked. Prices are only ranked when every deal is in the same currency.
 * Works entirely from the saved snapshots and the bundled resort dataset: nothing is sent anywhere.
 */
export function buildComparison(pins: readonly PinnedDeal[], facts: ResortFactsProvider): Row[] {
  const deals = pins.slice(0, MAX_COMPARE);
  const resorts: (ResortFacts | undefined)[] = deals.map((p) => (p.location ? facts.find(p.location) : undefined));
  const rows: Row[] = [];

  const starRow = (id: string, labelKey: string, values: readonly (number | null)[]): void => {
    if (values.every((v) => v === null)) return;
    const cells = values.map((v): Cell => (v === null ? { text: DASH } : { text: `${v}/5`, stars: v }));
    rows.push({ id, labelKey, cells, best: bestOf(values, true), differs: differs(cells.map((c) => c.text)) });
  };
  const numberRow = (id: string, labelKey: string, values: readonly (number | null)[], text: (v: number) => string, higherIsBetter: boolean): void => {
    if (values.every((v) => v === null)) return;
    const cells = values.map((v): Cell => ({ text: v === null ? DASH : text(v) }));
    rows.push({ id, labelKey, cells, best: bestOf(values, higherIsBetter), differs: differs(cells.map((c) => c.text)) });
  };
  const textRow = (id: string, labelKey: string, values: readonly (string | null | undefined)[]): void => {
    if (values.every((v) => !v)) return;
    const cells = values.map((v): Cell => ({ text: v || DASH }));
    rows.push({ id, labelKey, cells, best: new Set(), differs: differs(cells.map((c) => c.text)) });
  };

  starRow("overall", "overall", deals.map((p) => p.overall));
  for (const category of ALL_CATEGORIES) starRow(category.id, category.labelKey, deals.map((p) => p.ratings[category.id] ?? null));

  const sameCurrency = new Set(deals.map((p) => p.currency ?? "")).size === 1;
  const priced = deals.map((p) => p.price);
  if (sameCurrency && priced.some((v) => v !== null)) {
    const cells = deals.map((p): Cell => ({ text: p.priceText ?? DASH }));
    rows.push({ id: "price", labelKey: "cmpPrice", cells, best: bestOf(priced, false), differs: differs(cells.map((c) => c.text)) });
  } else {
    textRow("price", "cmpPrice", deals.map((p) => p.priceText));
  }
  textRow("dates", "cmpDates", deals.map((p) => p.dates));
  textRow("board", "cmpBoard", deals.map((p) => p.board));

  const metres = (v: number): string => `${v} m`;
  numberRow("village", "cmpVillageAlt", resorts.map((r) => r?.villageAltitudeM ?? null), metres, true);
  numberRow("top", "cmpTopAlt", resorts.map((r) => r?.topAltitudeM ?? null), metres, true);
  numberRow("vertical", "cmpVertical", resorts.map((r) => r?.verticalDropM ?? null), metres, true);
  if (resorts.some((r) => r !== undefined)) {
    numberRow("glacier", "cmpGlacier", resorts.map((r) => (r ? (r.glacier ? 1 : 0) : null)), (v) => (v === 1 ? "✓" : "✗"), true);
  }
  return rows;
}
