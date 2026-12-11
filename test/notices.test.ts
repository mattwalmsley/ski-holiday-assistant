import { describe, expect, it } from "vitest";
import { HolidayAnalyser } from "../src/analysis/analyser";
import { mergeRetry, retryableIndexes } from "../src/analysis/retry";
import { parseRetryAfter } from "../src/llm/adapters";
import { createProvider } from "../src/llm/factory";
import { LlmError, type LlmProvider, type LlmRequest } from "../src/llm/provider";
import { bundledResortFacts } from "../src/resorts/bundled";
import { DEFAULT_MESSAGES, englishTranslator } from "../src/i18n/english";
import { NoticeBoard, NoticesView } from "../src/ui/notices";
import type { Fetcher } from "../src/util";
import type { AnalysisReport, Listing, ReportNotice } from "../src/types";

const listing = (name: string, location = "Somewhere, France"): Listing => ({
  name, location, dates: "Sat 13 Mar", board: null, priceText: "£1", price: 1, currency: "GBP", extras: {},
});
const verdict = (index: number): object => ({ index, snowScore: 6, confidence: "high", reasoning: "r", valueNotes: "v", redFlags: [] });

class Flaky implements LlmProvider {
  readonly id = "gemini";
  readonly requests: LlmRequest[] = [];
  constructor(private readonly script: Array<"ok" | Error>) {}
  complete(request: LlmRequest): Promise<string> {
    this.requests.push(request);
    const step = this.script[Math.min(this.requests.length - 1, this.script.length - 1)];
    if (step instanceof Error) return Promise.reject(step);
    const indexes = [...request.user.matchAll(/"index":(\d+)/g)].map((m) => Number(m[1]));
    return Promise.resolve(JSON.stringify({ summary: "S", verdicts: indexes.map(verdict) }));
  }
}

const noClimate = { lookup: () => Promise.resolve(null) };
const twenty = Array.from({ length: 20 }, (_, i) => listing(`L${i}`));

describe("failed batches", () => {
  const busy = new LlmError("gemini request failed (503) after 4 attempts: { \"error\": { \"message\": \"high demand\" } }", 503);

  it("explains a busy provider in plain words, not raw JSON, and offers a retry for just that batch", async () => {
    const llm = new Flaky(["ok", "ok", busy, "ok"]);
    const report = await new HolidayAnalyser(llm, noClimate).analyse(twenty, 3);
    const failed = report.notices?.find((n) => n.id.startsWith("batch:"));
    expect(failed?.text).toContain("gemini is busy right now");
    expect(failed?.text).not.toContain("{");
    expect(failed?.retryIndexes).toEqual([10, 11, 12, 13, 14]);
    expect(report.verdicts).toHaveLength(15);
    expect(retryableIndexes(report)).toEqual([10, 11, 12, 13, 14]);
    expect(report.notes).toEqual(report.notices?.map((n) => n.text));
  });

  it("retry rates only the missing listings, keeps the rest, and clears the notice", async () => {
    const report = await new HolidayAnalyser(new Flaky(["ok", "ok", busy, "ok"]), noClimate).analyse(twenty, 3);
    const llm = new Flaky(["ok"]);
    const result = await new HolidayAnalyser(llm, noClimate).retry(report, retryableIndexes(report));
    expect(llm.requests).toHaveLength(1);
    expect(llm.requests[0]?.user).toContain('"index":10');
    expect(llm.requests[0]?.user).not.toContain('"index":0,');
    const merged = mergeRetry(report, result);
    expect(merged.verdicts.map((v) => v.index)).toEqual(Array.from({ length: 20 }, (_, i) => i));
    expect(merged.notices?.some((n) => n.id.startsWith("batch:"))).toBe(false);
    expect(retryableIndexes(merged)).toEqual([]);
  });

  it("keeps a notice when the retry fails again, and says so", async () => {
    const report = await new HolidayAnalyser(new Flaky(["ok", "ok", busy, "ok"]), noClimate).analyse(twenty, 3);
    const result = await new HolidayAnalyser(new Flaky([busy]), noClimate).retry(report, retryableIndexes(report)).catch((e: unknown) => e);
    expect(result).toBeInstanceOf(Error); // nothing rated at all: the caller shows an error, the report is unchanged
    expect(retryableIndexes(report)).toEqual([10, 11, 12, 13, 14]);
  });

  it("two failures in a row stop the run, and the unrated rest can all be retried", async () => {
    const report = await new HolidayAnalyser(new Flaky(["ok", busy, busy]), noClimate).analyse(twenty, 3);
    expect(report.notices?.map((n) => n.id).filter((id) => !id.startsWith("no-weather"))).toEqual(["batch:6", "batch:11", "stopped"]);
    expect(retryableIndexes(report)).toEqual(Array.from({ length: 15 }, (_, i) => i + 5));
  });
});

describe("weather notices", () => {
  it("are warnings with an id per resort, so each can be dismissed", async () => {
    const report = await new HolidayAnalyser(new Flaky(["ok"]), noClimate).analyse([listing("A", "Nowhere, France"), listing("B", "Elsewhere, Italy")], 3);
    expect(report.notices?.filter((n) => n.id.startsWith("no-weather:")).map((n) => n.id)).toEqual(["no-weather:Nowhere, France", "no-weather:Elsewhere, Italy"]);
    expect(report.notices?.every((n) => n.severity === "warning")).toBe(true);
  });

  it("flags an unverified location", async () => {
    const climate = { lookup: (q: string) => Promise.resolve({ resort: q, latitude: 1, longitude: 1, elevationM: null, month: 3, years: [], locationConfidence: "unverified" as const }) };
    const report = await new HolidayAnalyser(new Flaky(["ok"]), climate).analyse([listing("A", "Ghost, France")], 3);
    expect(report.notices?.[0]?.text).toContain("Couldn't confirm where \"Ghost, France\" is");
  });

  it("the resorts in Matt's screenshot now resolve from the dataset", () => {
    for (const place of ["Valloire/Valmeinier, France", "Auris en Oisans, France", "St Sorlin d'Arves, France", "Val Cenis, France", "Passo Tonale, Italy"]) {
      expect(bundledResortFacts().find(place), place).toBeDefined();
    }
  });
});

describe("provider backoff", () => {
  const delays: number[] = [];
  const policy = { maxAttempts: 4, baseDelayMs: 1000, jitter: 0.5, random: () => 1, maxDelayMs: 10_000, sleep: async (ms: number) => void delays.push(ms) };
  const seq = (responses: Array<() => Response>): Fetcher => {
    let i = 0;
    return async () => (responses[Math.min(i++, responses.length - 1)] as () => Response)();
  };
  const ok = (): Response => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "ok" }] } }] }));
  const busy = (headers: Record<string, string> = {}): Response => new Response("busy", { status: 503, headers });

  it("adds jitter to the exponential wait and never exceeds the cap", async () => {
    delays.length = 0;
    const llm = createProvider({ provider: "gemini", apiKey: "k", model: "m" }, seq([() => busy(), () => busy(), () => busy(), ok]), policy);
    await llm.complete({ system: "s", user: "u", json: true });
    expect(delays).toEqual([1500, 3000, 6000]);
  });

  it("honours Retry-After when it asks for longer, within the cap", async () => {
    delays.length = 0;
    const llm = createProvider({ provider: "gemini", apiKey: "k", model: "m" }, seq([() => busy({ "retry-after": "7" }), () => busy({ "retry-after": "999" }), ok]), policy);
    await llm.complete({ system: "s", user: "u", json: true });
    expect(delays).toEqual([7000, 10_000]);
  });

  it("parses Retry-After seconds and dates", () => {
    expect(parseRetryAfter("3")).toBe(3000);
    expect(parseRetryAfter("Wed, 21 Oct 2026 07:28:05 GMT", Date.parse("Wed, 21 Oct 2026 07:28:00 GMT"))).toBe(5000);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter("soon")).toBeNull();
  });

  it("classifies failures for the UI", () => {
    expect(new LlmError("x", 429).kind).toBe("busy");
    expect(new LlmError("x", 401).kind).toBe("auth");
    expect(new LlmError("x", 400).kind).toBe("other");
  });
});

describe("notices section", () => {
  const notice = (id: string, retry?: number[]): ReportNotice => ({ id, severity: "warning", text: `text ${id}`, ...(retry ? { retryIndexes: retry } : {}) });

  function setup(): { board: NoticeBoard; els: Record<string, HTMLElement>; view: NoticesView } {
    document.body.innerHTML = `<details id="b"><summary><span id="c"></span></summary><button id="clear"></button><button id="retry" hidden></button><ul id="l"></ul></details><span id="live"></span>`;
    const get = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
    const board = new NoticeBoard();
    const view = new NoticesView(document, englishTranslator, board, {
      box: get("b"), count: get("c"), list: get("l"), clearButton: get("clear"), retryButton: get("retry"), live: get("live"),
    });
    return { board, view, els: { b: get("b"), c: get("c"), l: get("l"), retry: get("retry"), live: get("live"), clear: get("clear") } };
  }

  it("is hidden when empty and shows a count badge otherwise, collapsed", () => {
    const { board, els } = setup();
    board.set([]);
    expect(els["b"]?.hidden).toBe(true);
    board.set([notice("a"), notice("b")]);
    expect(els["b"]?.hidden).toBe(false);
    expect((els["b"] as HTMLDetailsElement).open).toBe(false);
    expect(els["c"]?.textContent).toBe("2");
  });

  it("dismisses one notice at a time and clears all", () => {
    const { board, els } = setup();
    board.set([notice("a"), notice("b"), notice("c")]);
    (els["l"]?.querySelector(".notice-dismiss") as HTMLButtonElement).click();
    expect(board.all.map((n) => n.id)).toEqual(["b", "c"]);
    (els["clear"] as HTMLButtonElement).click();
    expect(board.count).toBe(0);
    expect(els["b"]?.hidden).toBe(true);
  });

  it("shows Retry only while some notice has listings to retry", () => {
    const { board, els } = setup();
    board.set([notice("a")]);
    expect(els["retry"]?.hidden).toBe(true);
    board.set([notice("a"), notice("b", [3, 4]), notice("c", [4, 9])]);
    expect(els["retry"]?.hidden).toBe(false);
    expect(board.retryIndexes).toEqual([3, 4, 9]);
  });

  it("announces new notices politely and renders text as text", () => {
    const { board, els } = setup();
    board.set([{ id: "x", severity: "warning", text: "<b>Val</b> missing" }]);
    expect(els["live"]?.textContent).toBe("1 notices");
    expect(els["l"]?.querySelector("b")).toBeNull();
    expect(els["l"]?.textContent).toContain("<b>Val</b> missing");
    expect(els["l"]?.querySelector(".notice-dismiss")?.getAttribute("aria-label")).toBe("Dismiss");
  });

  it("uses only keys that exist in the default locale", () => {
    for (const key of ["noticesTitle", "noticesClear", "noticeDismiss", "retryFailed", "statusRetrying", "errorRetry", "noticesCountLabel", "reasonBusy", "reasonAuth", "reasonNetwork", "noteUnverifiedLocation"]) {
      expect(DEFAULT_MESSAGES[key], key).toBeDefined();
    }
  });
});
