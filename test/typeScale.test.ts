import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { englishTranslator } from "../src/i18n/english";
import { themeButtonLabel } from "../src/theme";
import { ICONS } from "../src/ui/icons";

const PAGES = ["static/sidepanel.html", "static/options.html", "static/theme.css"];

describe("design tokens", () => {
  it.each(PAGES)("%s uses only the type-scale tokens for font sizes", (file) => {
    const css = readFileSync(file, "utf8");
    const bad = [...css.matchAll(/font-size\s*:\s*([^;}]+)/g)].map((m) => (m[1] ?? "").trim()).filter((v) => !/^var\(--fs-(xs|sm|md|lg)\)$/.test(v));
    expect(bad, file).toEqual([]);
  });

  it("theme.css defines the type, elevation and motion tokens, and turns motion off on request", () => {
    const theme = readFileSync("static/theme.css", "utf8");
    for (const name of ["--fs-xs", "--fs-sm", "--fs-md", "--fs-lg", "--elev-1", "--elev-2", "--ease-out", "--dur-1", "--dur-2", "--dur-3"]) expect(theme).toContain(`${name}:`);
    expect(theme).toMatch(/prefers-reduced-motion: reduce\) \{ \* \{ transition: none !important; animation: none !important; \}/);
  });

  it("the theme toggle uses bundled icons, not text glyphs", () => {
    const tr = englishTranslator();
    for (const pref of ["system", "light", "dark"] as const) expect(ICONS[themeButtonLabel(pref, tr).icon]).toBeDefined();
    expect(readFileSync("src/theme.ts", "utf8")).not.toMatch(/[◐☀☾]/);
    expect(readFileSync("static/options.html", "utf8")).not.toContain("↻");
  });

  it("the pin is a compact ghost button and the toast never relies on an animation to become visible", () => {
    expect(readFileSync("src/sidepanel/sidepanel.ts", "utf8")).toContain('el("button", "icon ghost pin-btn")');
    const theme = readFileSync("static/theme.css", "utf8");
    const toast = /\.toast \{([^}]*)\}/.exec(theme)?.[1] ?? "";
    expect(toast).not.toMatch(/opacity:\s*0/);
  });
});
