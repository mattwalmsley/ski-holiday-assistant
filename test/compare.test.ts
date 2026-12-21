import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_WEIGHTS } from "../src/compare/ratings";
import { buildComparison } from "../src/pinned/compare";
import { csvField, pinsCsv, summaryText } from "../src/pinned/export";
import { PinnedStore, type PinnedDeal } from "../src/pinned/pinned";
import { englishTranslator } from "../src/i18n/english";
import type { ResortFacts, ResortFactsProvider } from "../src/shared/resortFacts";

const pin = (over: Partial<PinnedDeal> = {}): PinnedDeal => ({
  id: "a", site: "x.example", pageUrl: "https://x.example/a", name: "Chalet A", location: "Tignes, France", dates: "Sat 13 Mar", priceText: "£900", price: 900, currency: "GBP",
  ratings: { snow: 4, value: 3 }, overall: 3.5, snowScore: 8, pinnedAt: "2026-12-11T10:00:00Z", ...over,
});
const facts = (byLocation: Record<string, Partial<ResortFacts>>): ResortFactsProvider => ({
  find: (text) => {
    const hit = Object.entries(byLocation).find(([k]) => text.includes(k));
    return hit ? ({ id: "x", name: hit[0], country: "FR", skiArea: null, latitude: 0, longitude: 0, villageAltitudeM: null, baseAltitudeM: null, topAltitudeM: null, verticalDropM: null, glacier: false, snowmakingPercent: null, source: "t", ...hit[1] }) : undefined;
  },
});
const row = (rows: ReturnType<typeof buildComparison>, id: string) => rows.find((r) => r.id === id);

describe("buildComparison", () => {
  const a = pin();
  const b = pin({ id: "b", name: "Hotel B", location: "Mayrhofen, Austria", dates: "Sun 14 Mar", priceText: "£700", price: 700, ratings: { snow: 4, value: 5 }, overall: 4.2, board: "Half Board" });

  it("marks the best per row, higher stars and lower price", () => {
    const rows = buildComparison([a, b], facts({}), DEFAULT_WEIGHTS);
    expect([...(row(rows, "value")?.best ?? [])]).toEqual([1]);
    expect([...(row(rows, "price")?.best ?? [])]).toEqual([1]);
    expect([...(row(rows, "overall")?.best ?? [])]).toEqual([1]);
  });

  it("flags differing rows only and marks no best when all are equal", () => {
    const rows = buildComparison([a, b], facts({}), DEFAULT_WEIGHTS);
    expect(row(rows, "snow")?.differs).toBe(false);
    expect(row(rows, "snow")?.best.size).toBe(0);
    expect(row(rows, "value")?.differs).toBe(true);
    expect(row(rows, "dates")?.differs).toBe(true);
  });

  it("does not rank prices in different currencies", () => {
    const rows = buildComparison([a, pin({ id: "c", priceText: "€600", price: 600, currency: "EUR" })], facts({}), DEFAULT_WEIGHTS);
    expect(row(rows, "price")?.best.size).toBe(0);
    expect(row(rows, "price")?.differs).toBe(true);
  });

  it("adds resort facts where known and shows a dash where not", () => {
    const rows = buildComparison([a, b], facts({ Tignes: { villageAltitudeM: 2100, topAltitudeM: 3456, verticalDropM: 900, glacier: true } }), DEFAULT_WEIGHTS);
    expect(row(rows, "village")?.cells.map((c) => c.text)).toEqual(["2100 m", "–"]);
    expect(row(rows, "glacier")?.cells.map((c) => c.text)).toEqual(["✓", "–"]);
    expect(row(buildComparison([a, b], facts({}), DEFAULT_WEIGHTS), "village")).toBeUndefined();
  });

  it("skips rating categories nobody has and shows board when any deal has it", () => {
    const rows = buildComparison([a, b], facts({}), DEFAULT_WEIGHTS);
    expect(row(rows, "apres")).toBeUndefined();
    expect(row(rows, "board")?.cells.map((c) => c.text)).toEqual(["–", "Half Board"]);
  });
});

describe("exports", () => {
  const tr = englishTranslator();
  const fmt = (iso: string) => iso.slice(0, 10);

  it("puts the saved date and price caveat on every line of the summary", () => {
    const text = summaryText([pin(), pin({ id: "b", name: "Hotel B" })], DEFAULT_WEIGHTS, tr, fmt);
    expect(text).toContain("Chalet A");
    expect(text).toContain("https://x.example/a");
    expect(text.match(/price may have changed/g)).toHaveLength(2);
    expect(text.match(/Saved 2026-12-11/g)).toHaveLength(2);
  });

  it("leaves out unsafe links", () => {
    expect(summaryText([pin({ pageUrl: "javascript:alert(1)" })], DEFAULT_WEIGHTS, tr, fmt)).not.toContain("javascript");
  });

  it("writes a CSV with a header, the saved date and the caveat on every row", () => {
    const lines = pinsCsv([pin(), pin({ id: "b", name: "Hotel, \"B\"" })], DEFAULT_WEIGHTS, tr).trim().split("\r\n");
    expect(lines[0]).toBe("name,location,dates,board,price,price_value,currency,overall_5,snow_5,link,saved,note");
    expect(lines).toHaveLength(3);
    for (const l of lines.slice(1)) {
      expect(l).toContain("2026-12-11");
      expect(l).toContain("may have changed");
    }
    expect(lines[2]).toContain('"Hotel, ""B"""');
  });

  it("neutralises spreadsheet formulas", () => {
    expect(csvField("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvField("+1")).toBe("'+1");
    expect(csvField("plain")).toBe("plain");
  });
});

describe("pins stay local", () => {
  it("keeps the board through storage", async () => {
    const data = new Map<string, unknown>();
    const area = { get: (k: string) => Promise.resolve(data.has(k) ? { [k]: data.get(k) } : {}), set: (o: Record<string, unknown>) => { for (const [k, v] of Object.entries(o)) data.set(k, v); return Promise.resolve(); }, remove: (k: string) => { data.delete(k); return Promise.resolve(); } };
    const store = new PinnedStore(area);
    await store.add(pin({ board: "Half Board" }));
    expect((await store.all())[0]?.board).toBe("Half Board");
  });

  it("is never imported by the code that talks to the AI", () => {
    const dirs = ["src/analysis", "src/background", "src/llm", "src/schema", "src/content"];
    for (const dir of dirs) {
      for (const f of readdirSync(dir, { recursive: true }) as string[]) {
        if (!f.endsWith(".ts")) continue;
        expect(readFileSync(`${dir}/${f}`, "utf8"), `${dir}/${f}`).not.toMatch(/pinned|PinnedStore/);
      }
    }
  });
});
