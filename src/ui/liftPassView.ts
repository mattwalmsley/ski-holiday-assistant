import type { LocaleFormat } from "../i18n/format";
import type { Translator } from "../i18n/translator";
import { priceWithPass, resolveLiftPass, type LiftPassInfo, type LiftPassSource, type LiftPassStatus } from "../pass/liftPass";
import type { Listing, ListingVerdict } from "../types";
import { iconSvg, type IconName } from "./icons";

const STATUS_KEY: Readonly<Record<LiftPassStatus, string>> = {
  included: "passIncluded", "not-included": "passNotIncluded", unknown: "passUnknown",
};
const SOURCE_KEY: Readonly<Record<LiftPassSource, string>> = { page: "passSrcPage", site: "passSrcSite", ai: "passSrcAi" };
const MARK: Readonly<Record<LiftPassStatus, IconName>> = { included: "check", "not-included": "close", unknown: "help" };

/** The verdict's view when the AI rated the listing, otherwise just the scraped facts (works with no AI at all). */
export function liftPassFor(listing: Listing, verdict: ListingVerdict | undefined): LiftPassInfo {
  return verdict?.liftPass ?? resolveLiftPass(listing.terms, null, listing.currency);
}

/** Short status for tables and exports, e.g. "Ski pass not included". */
export function liftPassLabel(info: LiftPassInfo, tr: Translator): string {
  return tr.t(STATUS_KEY[info.status]);
}

/**
 * The ski-pass line on a deal card. A fact (the listing, or the site's standard terms) is a solid chip;
 * an AI judgement or estimate is dashed and labelled, so the two can't be mistaken for each other.
 */
export class LiftPassView {
  constructor(private readonly doc: Document, private readonly tr: Translator, private readonly format: LocaleFormat) {}

  render(listing: Listing, verdict: ListingVerdict | undefined): HTMLElement {
    const info = liftPassFor(listing, verdict);
    const line = this.span("p", `pass pass-${info.status}`);
    const chip = this.span("span", `pass-chip${info.source === "ai" ? " pass-ai" : ""}`);
    chip.append(iconSvg(MARK[info.status], 14), this.tr.t(STATUS_KEY[info.status]));
    line.append(chip);
    if (info.source) {
      const src = this.span("span", "pass-src", this.tr.t(SOURCE_KEY[info.source]));
      line.append(src);
    }
    const est = info.estimate;
    if (est) {
      const chipEst = this.span("span", "pass-est", this.tr.t("passEstimate", this.format.money(est.perPerson, est.currency), est.days));
      chipEst.title = this.tr.t("passEstimateTitle");
      line.append(chipEst);
      const sum = priceWithPass(listing.terms, info);
      if (sum?.perPerson != null) {
        const text = sum.total !== null
          ? this.tr.t("passWithPassTotal", this.format.money(sum.perPerson, est.currency), this.format.money(sum.total, est.currency))
          : this.tr.t("passWithPass", this.format.money(sum.perPerson, est.currency));
        const total = this.span("span", "pass-est pass-sum", text);
        total.title = this.tr.t("passEstimateTitle");
        line.append(total);
      }
    }
    return line;
  }

  private span<K extends "p" | "span">(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
    const node = this.doc.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
}
