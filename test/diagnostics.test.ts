import { describe, expect, it } from "vitest";
import { NullDebugSink, PersistentDebugSink } from "../src/debug";
import { SchemaDiscovery, assessExtraction, type SchemaTester } from "../src/schema/discovery";
import { SchemaExtractor } from "../src/schema/extractor";
import { SchemaValidator } from "../src/schema/validator";
import type { ExtractionSchema, PageSample } from "../src/types";
import { GOOD_SCHEMA, ScriptedLlm, loadFixture } from "./helpers";

const validator = new SchemaValidator();
const doc = loadFixture("sunweb-like.html");

describe("extraction diagnostics", () => {
  it("counts matched cards and per-field hits", () => {
    const result = new SchemaExtractor().extract(doc, validator.parse(GOOD_SCHEMA));
    expect(result.diagnostics?.cardsMatched).toBe(4);
    expect(result.diagnostics?.fieldHits).toMatchObject({ name: 4, price: 4, location: 4, dates: 4, rating: 2 });
  });

  it("tells the LLM when the card selector matched nothing", () => {
    const schema = validator.parse({ card: ".nope", fields: { name: "h3", price: ".price" } });
    const problem = assessExtraction(new SchemaExtractor().extract(doc, schema), 4);
    expect(problem).toContain("matched 0 elements");
  });

  it("tells the LLM which field failed when cards matched but names were empty", () => {
    const schema = validator.parse({ card: "article.result-card", fields: { name: ".wrong-title", price: ".price" } });
    const problem = assessExtraction(new SchemaExtractor().extract(doc, schema), 4);
    expect(problem).toContain("matched 4 elements");
    expect(problem).toContain("name: 0/4");
    expect(problem).toContain("price: 4/4");
  });
});

describe("debug report", () => {
  const sample: PageSample = { url: "https://x.test/ski", host: "x.test", pathKey: "/ski", cardCount: 4, sampleHtml: "<a/>" };

  it("records the discovery conversation, including the per-field feedback sent to the LLM", async () => {
    const store = new Map<string, unknown>();
    const sink = new PersistentDebugSink({
      get: async (k) => store.get(k), set: async (k, v) => void store.set(k, v), remove: async (k) => void store.delete(k),
    });
    sink.begin("test");
    const bad = { card: "article.result-card", fields: { name: ".wrong", price: ".price" } };
    const llm = new ScriptedLlm([JSON.stringify(bad), JSON.stringify(GOOD_SCHEMA)]);
    const tester: SchemaTester = { test: async (s: ExtractionSchema) => new SchemaExtractor().extract(doc, s) };
    await new SchemaDiscovery(llm, validator, 2, sink).discover(sample, tester);

    const report = JSON.parse(await sink.buildReport({ extensionVersion: "t" })) as {
      meta: { extensionVersion: string };
      events: Array<{ kind: string; data: Record<string, unknown> }>;
    };
    expect(report.meta.extensionVersion).toBe("t");
    expect(report.events.map((e) => e.kind)).toEqual([
      "discovery-prompt", "discovery-reply", "discovery-test",
      "discovery-prompt", "discovery-reply", "discovery-test",
    ]);
    expect(String(report.events[3]?.data["user"])).toContain("name: 0/4");
    expect(JSON.stringify(report)).not.toMatch(/apiKey|sk-/);
  });

  it("clips very long strings and survives a fresh instance via the store", async () => {
    const store = new Map<string, unknown>();
    const kv = { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => void store.set(k, v), remove: async (k: string) => void store.delete(k) };
    const first = new PersistentDebugSink(kv);
    first.begin("run");
    first.record("big", { html: "x".repeat(50000) });
    const second = new PersistentDebugSink(kv); // simulates the service worker restarting
    const report = await second.buildReport({});
    expect(report).toContain("[clipped]");
    expect(report.length).toBeLessThan(25000);
    expect(new NullDebugSink().record()).toBeUndefined();
  });
});
