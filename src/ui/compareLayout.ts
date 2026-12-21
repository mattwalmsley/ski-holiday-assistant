import type { Cell } from "../pinned/compare";
import { iconSvg } from "./icons";

/**
 * Building blocks that keep the pinned list, Top 5 and the comparison table aligned row to row:
 * every row reserves the same thumbnail slot (photo or placeholder), and every comparison cell has the same
 * shape (a rating line when rated, then one value line holding the number, any AI tag and the Best badge inline).
 * Layout itself lives in sidepanel.html (`.thumb-slot`, `.pinned-list li`, `.compare-view`).
 */

/**
 * A fixed-size thumbnail slot. Without a usable photo (none, not https, or it fails to load) it keeps its size and
 * shows a neutral placeholder, so titles start at the same x in every row.
 */
export function thumbSlot(doc: Document, url: string | undefined): HTMLElement {
  const slot = doc.createElement("span");
  slot.className = "thumb-slot";
  slot.setAttribute("aria-hidden", "true");
  slot.append(iconSvg("downhillSkiing", 18));
  if (!url?.startsWith("https://")) {
    slot.classList.add("empty");
    return slot;
  }
  const img = doc.createElement("img");
  img.className = "thumb";
  img.alt = "";
  img.loading = "lazy";
  img.decoding = "async";
  img.referrerPolicy = "no-referrer";
  img.width = img.height = 80;
  img.addEventListener("error", () => {
    img.remove();
    slot.classList.add("empty");
  });
  img.src = url;
  slot.append(img);
  return slot;
}

export interface CompareCellText {
  /** Rating category name, for the mountains' accessible label. */
  readonly label: string;
  /** "Best" badge text. */
  readonly best: string;
  /** AI estimate tag text and its tooltip. */
  readonly estimateTag: string;
  readonly estimateTitle: string;
  /** "4.0" for scores, "4" for whole-star categories. */
  readonly starsNumber: (cell: Cell) => string;
  /** Renders the five mountains. */
  readonly mountains: (stars: number, label: string) => HTMLElement;
}

/**
 * One comparison cell: `.cell-stars` above a single `.cell-line` with the value and badges. In a rating row every
 * cell gets the `.cell-stars` line, left empty for a deal with no rating, so the value lines stay level.
 */
export function compareCell(doc: Document, cell: Cell, best: boolean, text: CompareCellText, ratingRow = cell.stars !== undefined): HTMLTableCellElement {
  const td = doc.createElement("td");
  if (best) td.classList.add("best");
  if (cell.estimate) td.classList.add("estimate");
  const line = doc.createElement("div");
  line.className = "cell-line";
  if (ratingRow) {
    const stars = doc.createElement("div");
    stars.className = "cell-stars";
    if (cell.stars !== undefined) stars.append(text.mountains(cell.stars, text.label));
    td.append(stars);
  }
  if (cell.stars !== undefined) {
    line.append(span(doc, "cell-value", `${text.starsNumber(cell)}/5`));
  } else {
    line.append(span(doc, "cell-value", cell.text));
  }
  if (cell.estimate) {
    const tag = span(doc, "guess", text.estimateTag);
    tag.title = text.estimateTitle;
    line.append(tag);
  }
  if (best) line.append(span(doc, "best-mark", text.best));
  td.append(line);
  return td;
}

function span(doc: Document, className: string, text: string): HTMLSpanElement {
  const s = doc.createElement("span");
  s.className = className;
  s.textContent = text;
  return s;
}
