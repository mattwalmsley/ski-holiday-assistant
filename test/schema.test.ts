import { describe, expect, it } from "vitest";
import { SchemaCache, type KeyValueStore } from "../src/schema/cache";
import { SchemaDiscovery, assessExtraction, type SchemaTester } from "../src/schema/discovery";
import { SchemaExtractor } from "../src/schema/extractor";
import { SchemaError, SchemaValidator } from "../src/schema/validator";
import type { ExtractionSchema, PageSample } from "../src/types";
import { GOOD_SCHEMA, ScriptedLlm, loadFixture } from "./helpers";
import { LlmError, LlmReplyError } from "../src/llm/provider";

const validator = new SchemaValidator();

describe("SchemaValidator", () => {
  it("accepts a good schema (string and object rules)", () => {
    const schema = validator.parse(GOOD_SCHEMA);
    expect(schema.card).toBe("article.result-card");
    expect(schema.fields["price"]?.pattern).toContain("£");
    expect(schema.fields["name"]?.selector).toBe(".result-title");
  });

  it.each([
    ["not an object", "hello"],
    ["no card", { fields: { name: "h3", price: ".p" } }],
    ["bad selector", { card: "div[", fields: { name: "h3", price: ".p" } }],
    ["missing price", { card: "div", fields: { name: "h3" } }],
    ["bad field name", { card: "div", fields: { name: "h3", price: ".p", "Bad Key": "x" } }],
    ["unsafe regex", { card: "div", fields: { name: "h3", price: { selector: ".p", pattern: "(a+)+$" } } }],
    ["bad attribute", { card: "div", fields: { name: "h3", price: { selector: ".p", attribute: "onclick=x" } } }],
  ])("rejects %s", (_label, raw) => {
    expect(() => validator.parse(raw)).toThrow(SchemaError);
  });
});

describe("SchemaExtractor", () => {
  const doc = loadFixture("sunweb-like.html");
  const result = new SchemaExtractor().extract(doc, validator.parse(GOOD_SCHEMA));

  it("extracts every card with parsed prices", () => {
    expect(result.listings).toHaveLength(4);
    expect(result.listings.map((l) => l.price)).toEqual([457, 448, 1249, 512]);
    expect(result.listings[0]?.currency).toBe("GBP");
    expect(result.listings[0]?.location).toBe("Valfréjus, Valfréjus, France");
    expect(result.listings[0]?.extras["rating"]).toBe("7");
  });

  it("reports an invalid field selector from the real DOM instead of throwing", () => {
    const bad: ExtractionSchema = {
      card: "article.result-card",
      fields: { name: { selector: "h3:not(" }, price: { selector: ".price" } },
    };
    expect(new SchemaExtractor().extract(doc, bad).error).toContain('"name"');
  });

  it("uses the current price, not the struck-through one", () => {
    expect(result.listings[1]?.priceText).toBe("£448");
  });

  it("reports a bad card selector instead of throwing", () => {
    const bad: ExtractionSchema = { card: "div[", fields: { name: { selector: "h3" }, price: { selector: ".p" } } };
    expect(new SchemaExtractor().extract(doc, bad).error).toContain("Invalid CSS selector");
  });
});

class DomTester implements SchemaTester {
  calls = 0;
  constructor(private readonly doc: Document) {}
  async test(schema: ExtractionSchema) {
    this.calls++;
    return new SchemaExtractor().extract(this.doc, schema);
  }
}

const sample: PageSample = {
  url: "https://example.com/ski", host: "example.com", pathKey: "/ski", cardCount: 4, sampleHtml: "<article>…</article>",
};

describe("SchemaDiscovery", () => {
  const doc = loadFixture("sunweb-like.html");

  it("learns a schema on the first try, tolerating ``` fences", async () => {
    const llm = new ScriptedLlm(["Sure!\n```json\n" + JSON.stringify(GOOD_SCHEMA) + "\n```"]);
    const schema = await new SchemaDiscovery(llm, validator).discover(sample, new DomTester(doc));
    expect(schema.card).toBe("article.result-card");
    expect(llm.requests).toHaveLength(1);
    expect(llm.requests[0]?.system).toContain("untrusted");
  });

  it("retries with feedback when the first schema matches nothing", async () => {
    const wrong = { card: ".nope", fields: { name: "h3", price: ".price" } };
    const llm = new ScriptedLlm([JSON.stringify(wrong), JSON.stringify(GOOD_SCHEMA)]);
    const tester = new DomTester(doc);
    const schema = await new SchemaDiscovery(llm, validator).discover(sample, tester);
    expect(schema.card).toBe("article.result-card");
    expect(tester.calls).toBe(2);
    expect(llm.requests[1]?.user).toContain("Your previous attempt failed");
    expect(llm.requests[1]?.user).toContain("matched 0 elements");
  });

  it("retries with feedback when the reply was cut off at the token limit, keeping the page sample first", async () => {
    let calls = 0;
    const requests: string[] = [];
    const cutOff = {
      id: "gemini",
      complete: async (request: { user: string }) => {
        requests.push(request.user);
        if (++calls === 1) throw new LlmReplyError("gemini (gemini-helium) hit its output-token limit", "truncated", "MAX_TOKENS", "{\"card\":");
        return JSON.stringify(GOOD_SCHEMA);
      },
    };
    const schema = await new SchemaDiscovery(cutOff, validator).discover(sample, new DomTester(doc));
    expect(schema.card).toBe("article.result-card");
    expect(requests[1]).toContain("output-token limit");
    expect(requests[1]?.startsWith(requests[0] ?? "x")).toBe(true); // same start: cacheable
  });

  it("does not retry an auth failure", async () => {
    const llm = { id: "x", complete: async () => { throw new LlmError("bad key", 401); } };
    await expect(new SchemaDiscovery(llm, validator).discover(sample, new DomTester(doc))).rejects.toMatchObject({ status: 401 });
  });

  it("retries when the card selector is too narrow", async () => {
    const narrow = { ...GOOD_SCHEMA, card: "article[data-id='1']" };
    const llm = new ScriptedLlm([JSON.stringify(narrow), JSON.stringify(GOOD_SCHEMA)]);
    await new SchemaDiscovery(llm, validator).discover(sample, new DomTester(doc));
    expect(llm.requests[1]?.user).toContain("too narrow");
  });

  it("gives up after maxAttempts with a clear error", async () => {
    const llm = new ScriptedLlm(["not json", "still not json"]);
    await expect(new SchemaDiscovery(llm, validator).discover(sample, new DomTester(doc))).rejects.toThrow(
      /Could not learn/,
    );
  });
});

class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, unknown>();
  async get(key: string) { return this.data.get(key); }
  async set(key: string, value: unknown) { this.data.set(key, value); }
  async remove(key: string) { this.data.delete(key); }
}

describe("SchemaCache", () => {
  it("round-trips a schema and drops corrupted entries", async () => {
    const store = new MemoryStore();
    const cache = new SchemaCache(store, validator);
    const key = SchemaCache.keyFor("a.com", "/ski");
    await cache.save(key, validator.parse(GOOD_SCHEMA));
    expect((await cache.load(key))?.card).toBe("article.result-card");
    store.data.set(key, { card: "div[", fields: {} });
    expect(await cache.load(key)).toBeNull();
    expect(store.data.has(key)).toBe(false);
  });

  it("normalises paths", () => {
    expect(SchemaCache.pathKey("/")).toBe("/");
    expect(SchemaCache.pathKey("/Ski-Holidays/valfrejus/9981")).toBe("/ski-holidays/valfrejus/:id");
  });
});

describe("Crystal Ski (real HTML, from a debug report)", () => {
  // The schema Gemini produced for this page; cards hit 10/10 names but prices failed to parse.
  const schema = new SchemaValidator().parse({
    card: '[data-test-id="hotel-card"]',
    fields: {
      name: '[data-test-id="hotel-name"]',
      location: ".ResultsListItem__location span",
      price: { selector: '[data-test-id="price-amount"]' },
      dates: '.ResultsListItem__hotelExtrasItems li[aria-label="duration"] span:nth-child(2)',
      board: '.ResultsListItem__hotelExtrasItems li[aria-label="board basis"] span:nth-child(2)',
    },
  });
  const doc = loadFixture("crystalski-real.html");
  const result = new SchemaExtractor().extract(doc, schema);

  it("matches the cards and reads their names", () => {
    expect(result.diagnostics?.cardsMatched).toBe(2);
    expect(result.listings).toHaveLength(2);
  });

  it("parses the price even though the currency symbol sits in a sibling element", () => {
    expect(result.listings.map((l) => l.price)).toEqual([1080, expect.any(Number)]);
    expect(result.listings[0]).toMatchObject({ currency: "GBP", priceText: "£1080" });
  });

  it("is judged good enough by the discovery check", () => {
    expect(assessExtraction(result, 2)).toBeNull();
  });
});

describe("Igluski (structure from a real debug report)", () => {
  const schema = new SchemaValidator().parse({
    card: "div.search-results",
    fields: {
      name: ".search-result__title",
      location: ".search-result__location",
      price: ".search-results__price-now",
      dates: ".search-result__date",
      board: ".search-result__board",
      nights: ".search-result__nights",
      rating: { selector: ".faceted-search__rating-wrapper", attribute: "title" },
    },
  });
  const result = new SchemaExtractor().extract(loadFixture("igluski-like.html"), schema);

  it("reads the current price (not the 'Was' price), the rating attribute and the lazy-loaded photo", () => {
    expect(result.listings.map((l) => l.price)).toEqual([642, 686]);
    expect(result.listings[1]?.extras["rating"]).toBe("Star review 4 out of 5");
    expect(result.listings[0]?.imageUrl).toBe("https://content.igluski.com/images/_i1?width=337");
    expect(assessExtraction(result, 2)).toBeNull();
  });
});
