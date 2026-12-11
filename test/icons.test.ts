import { describe, expect, it } from "vitest";
import { hydrateIcons, iconSvg } from "../src/ui/icons";

describe("icons", () => {
  it("draws the analyse icon as a single decorative path", () => {
    const svg = iconSvg("analyse", 24);
    expect(svg.getAttribute("width")).toBe("24");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.querySelectorAll("path")).toHaveLength(1);
  });

  it("composes the re-learn icon: brain shapes masked around a refresh badge, with unique mask ids", () => {
    const a = iconSvg("relearn");
    const b = iconSvg("relearn");
    expect(a.querySelector("mask circle")).not.toBeNull();
    expect(a.querySelectorAll("g[mask] path")).toHaveLength(2); // the two brain shapes
    expect(a.querySelectorAll(":scope > path")).toHaveLength(1); // the refresh badge sits on top
    expect(a.querySelector("mask")?.id).not.toBe(b.querySelector("mask")?.id);
    expect(a.querySelector("g[mask]")?.getAttribute("mask")).toBe(`url(#${a.querySelector("mask")?.id})`);
  });

  it("hydrates data-icon placeholders and ignores unknown names", () => {
    document.body.innerHTML = '<button><span data-icon="relearn" data-size="24"></span></button><span data-icon="nope"></span>';
    hydrateIcons(document);
    expect(document.querySelector("button svg")?.getAttribute("height")).toBe("24");
    expect(document.querySelector('[data-icon="nope"]')?.children).toHaveLength(0);
  });
});
