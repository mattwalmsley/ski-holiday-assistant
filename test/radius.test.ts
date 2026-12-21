import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Shapes come from the radius tokens in tokens.css (via the --r-* aliases in theme.css); literal values drift. */
const FILES = ["static/sidepanel.html", "static/options.html", "static/theme.css"];
const RADIUS = /(?:border(?:-(?:top|bottom)-(?:left|right))?|-webkit-border)?-?radius\s*:\s*([^;}]+)/g;

describe("border radius", () => {
  it.each(FILES)("%s uses only radius tokens", (file) => {
    const css = readFileSync(file, "utf8");
    const bad = [...css.matchAll(RADIUS)].map((m) => (m[1] ?? "").trim()).filter((value) => !/^var\(--[\w-]+\)$/.test(value));
    expect(bad, `literal radius values in ${file}`).toEqual([]);
  });

  it("theme.css defines the aliases the pages use", () => {
    const theme = readFileSync("static/theme.css", "utf8");
    const tokens = readFileSync("static/tokens.css", "utf8");
    for (const name of ["--r-control", "--r-card", "--r-badge", "--r-thumb"]) expect(theme).toContain(`${name}:`);
    for (const name of ["--radius-sm", "--radius-md", "--radius-lg", "--radius-pill"]) expect(tokens).toContain(`${name}:`);
    const used = new Set(FILES.flatMap((f) => [...readFileSync(f, "utf8").matchAll(/var\((--r-[\w-]+)\)/g)].map((m) => m[1])));
    for (const name of used) expect(theme, name).toContain(`${name}:`);
  });

  it("every button shares one radius and the compact buttons share one height", () => {
    const theme = readFileSync("static/theme.css", "utf8");
    expect(theme).toMatch(/button, select, input \{[^}]*border-radius: var\(--r-control\)/);
    expect(theme).toMatch(/button\.icon, button\.sm[^{]*\{\s*min-height: var\(--control-h-sm\)/);
    for (const file of ["static/sidepanel.html", "static/options.html"]) {
      const css = readFileSync(file, "utf8");
      // No page restyles a button's radius or hard-codes a pixel height on a button rule.
      expect(css, file).not.toMatch(/(?:\.btn|\.pin-btn|\.notice-dismiss|button)[^{}]*\{[^}]*(?:border-radius|min-height: \d+px|height: \d+px)/);
    }
  });
});
