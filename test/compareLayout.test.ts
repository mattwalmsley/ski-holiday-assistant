import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Cell } from "../src/pinned/compare";
import { compareCell, thumbSlot, type CompareCellText } from "../src/ui/compareLayout";

const text: CompareCellText = {
  label: "Value",
  best: "Best",
  estimateTag: "AI",
  estimateTitle: "AI estimate",
  starsNumber: (cell) => (cell.score ? (cell.stars ?? 0).toFixed(1) : String(cell.stars)),
  mountains: () => {
    const m = document.createElement("span");
    m.className = "mtns";
    return m;
  },
};

/** The shape of a cell as class names, row by row, so two cells can be compared for alignment. */
const shape = (td: HTMLElement): string[][] => [...td.children].map((row) => [row.className, ...[...row.children].map((c) => c.className)]);

describe("thumbSlot", () => {
  it("reserves the same slot with or without a photo", () => {
    const withPhoto = thumbSlot(document, "https://img.example/a.jpg");
    const without = thumbSlot(document, undefined);
    const notHttps = thumbSlot(document, "http://img.example/a.jpg");
    for (const slot of [withPhoto, without, notHttps]) expect(slot.className.split(" ")[0]).toBe("thumb-slot");
    expect(withPhoto.querySelector("img.thumb")).not.toBeNull();
    expect(withPhoto.classList.contains("empty")).toBe(false);
    expect(without.classList.contains("empty")).toBe(true);
    expect(without.querySelector("svg")).not.toBeNull();
    expect(notHttps.querySelector("img")).toBeNull();
  });

  it("keeps the slot and shows the placeholder when the photo fails to load", () => {
    const slot = thumbSlot(document, "https://img.example/broken.jpg");
    slot.querySelector("img")?.dispatchEvent(new Event("error"));
    expect(slot.querySelector("img")).toBeNull();
    expect(slot.classList.contains("empty")).toBe(true);
    expect(slot.querySelector("svg")).not.toBeNull();
  });
});

describe("compareCell", () => {
  const rated: Cell = { text: "4/5", stars: 4 };

  it("puts the Best badge on the value line, not on a line of its own", () => {
    const best = compareCell(document, rated, true, text);
    const plain = compareCell(document, rated, false, text);
    // Same rows in the same order: a rating line, then one value line.
    expect(shape(best).map((r) => r[0])).toEqual(["cell-stars", "cell-line"]);
    expect(shape(plain).map((r) => r[0])).toEqual(["cell-stars", "cell-line"]);
    expect(best.querySelector(".cell-line > .best-mark")?.textContent).toBe("Best");
    expect(best.querySelector(".cell-line .cell-value")?.textContent).toBe("4/5");
    expect(best.classList.contains("best")).toBe(true);
    expect(plain.querySelector(".best-mark")).toBeNull();
  });

  it("keeps an empty rating line for an unrated deal in a rating row, so value lines stay level", () => {
    const missing = compareCell(document, { text: "–" }, false, text, true);
    expect(shape(missing).map((r) => r[0])).toEqual(["cell-stars", "cell-line"]);
    expect(missing.querySelector(".cell-stars")?.children.length).toBe(0);
    expect(missing.querySelector(".cell-value")?.textContent).toBe("–");
    // Outside a rating row a text cell has no rating line at all.
    expect(shape(compareCell(document, { text: "–" }, false, text)).map((r) => r[0])).toEqual(["cell-line"]);
  });

  it("formats scores with one decimal and whole stars without", () => {
    expect(compareCell(document, { text: "", stars: 4, score: true }, false, text).querySelector(".cell-value")?.textContent).toBe("4.0/5");
    expect(compareCell(document, rated, false, text).querySelector(".cell-value")?.textContent).toBe("4/5");
  });

  it("gives text cells one value line holding the AI tag and the badge", () => {
    const td = compareCell(document, { text: "£40", estimate: true }, true, text);
    expect(shape(td)).toEqual([["cell-line", "cell-value", "guess", "best-mark"]]);
    expect(td.classList.contains("estimate")).toBe(true);
    expect(td.querySelector(".guess")?.getAttribute("title")).toBe("AI estimate");
  });
});

describe("pinned and compare layout CSS", () => {
  const css = readFileSync("static/sidepanel.html", "utf8");
  const rule = (selector: string): string => {
    const at = css.indexOf(`\n    ${selector} {`); // a rule of its own, not part of a selector list
    expect(at, selector).toBeGreaterThan(-1);
    return css.slice(at, css.indexOf("}", at));
  };

  it("lays pinned rows out on fixed columns, not space-between flex", () => {
    expect(rule(".pinned-list li")).toContain("display: grid");
    expect(rule(".pinned-list li")).not.toContain("space-between");
    expect(rule(".pinned-list .pin-main")).toContain("grid-template-columns: 40px");
    expect(rule(".deals .deal-main")).toContain("grid-template-columns: 40px");
  });

  it("gives the thumbnail slot a fixed size", () => {
    expect(rule(".thumb-slot")).toMatch(/width: 40px;.*height: 40px/);
  });

  it("uses equal deal columns, tabular numbers and an inline badge in the comparison", () => {
    expect(rule(".compare-view table")).toContain("table-layout: fixed");
    expect(rule(".compare-view td")).toContain("tabular-nums");
    expect(rule(".compare-view .cell-line")).toContain("display: flex");
    expect(rule(".compare-view .cell-stars")).not.toContain("column");
  });
});
