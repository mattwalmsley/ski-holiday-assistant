// @vitest-environment node
// The validator runs in the extension's background service worker, which has no `document`.
import { describe, expect, it } from "vitest";
import { SchemaError, SchemaValidator } from "../src/schema/validator";

describe("SchemaValidator without a DOM (service-worker conditions)", () => {
  it("really has no document in this environment", () => {
    expect(typeof document).toBe("undefined");
  });

  it.each([
    '[data-qa="product-card"]',
    "article.result-card",
    "div > .a + .b ~ span:not(.x)",
    "a[href^='/ski']",
    "li:nth-child(2n+1)",
    'img[alt="a ] b"]',
  ])("accepts valid selector %s", (selector) => {
    const schema = new SchemaValidator().parse({ card: selector, fields: { name: "h3", price: ".price" } });
    expect(schema.card).toBe(selector);
  });

  it.each(["div[", "a)", ".x { color: red }", "", "a[href='x]", "div; drop"])("rejects malformed selector %j", (selector) => {
    expect(() => new SchemaValidator().parse({ card: selector, fields: { name: "h3", price: ".price" } })).toThrow(SchemaError);
  });
});
