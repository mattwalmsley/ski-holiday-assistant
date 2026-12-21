import type { Translator } from "../i18n/translator";

const SVG_NS = "http://www.w3.org/2000/svg";
/** Two peaks taken from the brand mark: a tall front peak with a smaller one behind it. */
const PEAKS = "M1 20 L10 3 L19 20 Z M13 20 L19 9 L25 20 Z";
const COUNT = 5;

export type RatingLevel = "low" | "mid" | "high";

export const levelFor = (stars: number): RatingLevel => (stars >= 4 ? "high" : stars >= 3 ? "mid" : "low");

/** Share of each of the five glyphs that is filled: 0, 0.5 or 1, from a rating rounded to the nearest half. */
export function fillShares(stars: number): number[] {
  const halves = Math.round(Math.min(COUNT, Math.max(0, stars)) * 2) / 2;
  return Array.from({ length: COUNT }, (_, i) => Math.min(1, Math.max(0, halves - i)));
}

/**
 * Five mountains, filled in halves, used for every rating. Everything about the glyph (shape, size,
 * fill method) lives here; colours and clipping come from the `.mtn*` rules in sidepanel.html.
 * Never colour-only: the label names the number, and the caller shows "n/5" beside it.
 */
export class MountainRating {
  constructor(private readonly doc: Document, private readonly translator: Translator) {}

  render(stars: number, categoryLabel: string, estimate = false): HTMLElement {
    const wrap = this.doc.createElement("span");
    wrap.className = `mtns lvl-${levelFor(stars)}`;
    wrap.setAttribute("role", "img");
    wrap.setAttribute("aria-label", this.translator.t(estimate ? "ratingLabelEstimate" : "ratingLabel", categoryLabel, stars));
    for (const share of fillShares(stars)) {
      const cell = this.doc.createElement("span");
      cell.className = "mtn";
      cell.setAttribute("aria-hidden", "true");
      cell.append(this.peak("mtn-base"));
      if (share > 0) {
        const on = this.peak("mtn-on");
        on.classList.add(share >= 1 ? "full" : "half");
        cell.append(on);
      }
      wrap.append(cell);
    }
    return wrap;
  }

  /** One small mountain for badges next to a number ("8/10"); decorative, the badge carries the label. */
  mark(): HTMLElement {
    const cell = this.doc.createElement("span");
    cell.className = "mtn mtn-mark";
    cell.setAttribute("aria-hidden", "true");
    const svg = this.peak("mtn-on full");
    cell.append(svg);
    return cell;
  }

  /**
   * A compact overall-score badge for tight rows (Top 5): a mountain and the score as the results card
   * writes it ("3.8"), with an accessible label. `text` comes from LocaleFormat.rating so the number matches.
   */
  scoreBadge(score: number, text: string, label: string): HTMLElement {
    const badge = this.doc.createElement("span");
    badge.className = `badge s${levelFor(score)}`;
    badge.setAttribute("role", "img");
    badge.setAttribute("aria-label", this.translator.t("ratingLabel", label, text));
    badge.append(this.mark(), this.doc.createTextNode(text));
    return badge;
  }

  private peak(className: string): SVGSVGElement {
    const svg = this.doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 26 22");
    svg.setAttribute("class", className);
    svg.setAttribute("focusable", "false");
    const path = this.doc.createElementNS(SVG_NS, "path");
    path.setAttribute("d", PEAKS);
    path.setAttribute("fill", "currentColor");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.5");
    path.setAttribute("stroke-linejoin", "round");
    svg.append(path);
    return svg;
  }
}
