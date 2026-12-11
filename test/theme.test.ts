import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (name: string): string => readFileSync(join(__dirname, "..", "static", name), "utf8");

/** Declarations (`--name: value`) of the first block whose selector contains `selector`. */
function block(css: string, selector: string): Map<string, string> {
  const start = css.indexOf(selector);
  if (start === -1) throw new Error(`no block for ${selector}`);
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  const out = new Map<string, string>();
  for (const m of css.slice(open + 1, close).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out.set(m[1] as string, (m[2] as string).trim());
  return out;
}

const tokens = read("tokens.css");
const theme = read("theme.css");

function resolver(...layers: Array<Map<string, string>>): (name: string) => string {
  const merged = new Map<string, string>();
  for (const layer of layers) for (const [k, v] of layer) merged.set(k, v);
  const resolve = (name: string): string => {
    const raw = merged.get(name);
    if (raw === undefined) throw new Error(`undefined ${name}`);
    const ref = /^var\((--[\w-]+)\)$/.exec(raw);
    return ref ? resolve(ref[1] as string) : raw;
  };
  return resolve;
}

const lightBase = block(tokens, ":root {");
const darkTokens = block(tokens, ':root[data-theme="dark"] {');
const darkViaMedia = block(tokens, ':root:not([data-theme="light"]) {');
const themeLight = block(theme, ":root {");
const themeDark = block(theme, ':root[data-theme="dark"] {');

const light = resolver(lightBase, themeLight);
const dark = resolver(lightBase, darkTokens, themeLight, themeDark);

function luminance(hex: string): number {
  const channel = (i: number): number => {
    const c = Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe("brand theme", () => {
  it("dark tokens are identical whether chosen by the system or by the setting", () => {
    expect([...darkViaMedia]).toEqual([...darkTokens]);
  });

  const themes = [["light", light], ["dark", dark]] as const;

  it.each(themes)("%s: rating snowflakes are visible (>= 3:1) on page, card and sunken backgrounds", (_name, v) => {
    for (const flake of ["--rate-low", "--rate-mid", "--rate-high"]) {
      for (const bg of ["--c-bg", "--c-surface", "--c-surface-sunken"]) {
        expect(contrast(v(flake), v(bg)), `${flake} on ${bg}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it.each(themes)("%s: text pairs used by the panel meet AA (4.5:1)", (_name, v) => {
    const pairs: Array<[string, string]> = [
      ["--c-text", "--c-bg"], ["--c-text", "--c-surface"], ["--c-text-muted", "--c-surface"], ["--c-text-muted", "--c-surface-sunken"],
      ["--c-link", "--c-surface"], ["--c-link", "--c-surface-sunken"], ["--c-on-primary", "--c-primary"], ["--c-on-primary", "--c-primary-hover"],
      ["--c-snow-high-fg", "--c-snow-high-bg"], ["--c-snow-mid-fg", "--c-snow-mid-bg"], ["--c-snow-low-fg", "--c-snow-low-bg"],
      ["--c-error", "--c-surface"], ["--c-error", "--c-bg"], ["--c-on-accent", "--c-accent"],
    ];
    for (const [fg, bg] of pairs) expect(contrast(v(fg), v(bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });
});
