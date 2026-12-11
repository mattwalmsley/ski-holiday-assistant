import { describe, expect, it } from "vitest";
import { englishTranslator } from "../src/i18n/english";
import { fillShares, levelFor, MountainRating } from "../src/ui/mountainRating";

describe("mountain rating", () => {
  it("fills in halves and clamps", () => {
    expect(fillShares(3.5)).toEqual([1, 1, 1, 0.5, 0]);
    expect(fillShares(3.7)).toEqual([1, 1, 1, 0.5, 0]); // 3.7 rounds to 3.5
    expect(fillShares(3.8)).toEqual([1, 1, 1, 1, 0]); // 3.8 rounds to 4
    expect(fillShares(0)).toEqual([0, 0, 0, 0, 0]);
    expect(fillShares(9)).toEqual([1, 1, 1, 1, 1]);
  });

  it("colours by level", () => {
    expect([levelFor(2), levelFor(3), levelFor(4.5)]).toEqual(["low", "mid", "high"]);
  });

  it("renders five mountains with a text label and no colour-only meaning", () => {
    const el = new MountainRating(document, englishTranslator()).render(3.5, "Value");
    expect(el.getAttribute("role")).toBe("img");
    expect(el.getAttribute("aria-label")).toBe("Value: 3.5 out of 5");
    expect(el.className).toContain("lvl-mid");
    expect(el.querySelectorAll(".mtn")).toHaveLength(5);
    expect(el.querySelectorAll(".mtn-on.full")).toHaveLength(3);
    expect(el.querySelectorAll(".mtn-on.half")).toHaveLength(1);
    expect(el.querySelectorAll(".mtn-base")).toHaveLength(5);
  });

  it("draws a 1-10 score as a coloured mountain badge with a spoken label", () => {
    const rating = new MountainRating(document, englishTranslator());
    const badge = rating.scoreBadge(8, "Snow-sureness");
    expect(badge.className).toContain("shigh");
    expect(badge.textContent).toBe("8/10");
    expect(badge.getAttribute("aria-label")).toBe("Snow-sureness: 8 out of 10");
    expect(badge.querySelectorAll("svg")).toHaveLength(1);
    expect(rating.scoreBadge(5, "x").className).toContain("smid");
    expect(rating.scoreBadge(2, "x").className).toContain("slow");
  });
});
