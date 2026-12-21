import type { ExtractionSchema, FieldRule } from "../types";
import { asRecord, asString } from "../util";

export class SchemaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SchemaError";
  }
}

/** name, location, price, dates, board, up to 5 extras, and the optional deal `link`. */
const MAX_FIELDS = 11;
const MAX_PATTERN_LEN = 200;
const FIELD_KEY = /^[a-z][a-z0-9_]{0,24}$/;
/** Nested quantifiers like (a+)+ can trigger catastrophic backtracking. */
const NESTED_QUANTIFIER = /\([^)]*[+*][^)]*\)[+*{]/;

const CLOSERS: Readonly<Record<string, string>> = { "]": "[", ")": "(" };

/** Cheap, DOM-free check: no stray punctuation, balanced brackets/parens, closed quotes. */
export function looksLikeSelector(selector: string): boolean {
  if (selector.trim() === "" || /[{};<]/.test(selector)) return false;
  const stack: string[] = [];
  let quote: string | null = null;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector.charAt(i);
    if (ch === "\\") {
      i++; // skip escaped character
    } else if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[" || ch === "(") {
      stack.push(ch);
    } else if (ch === "]" || ch === ")") {
      if (stack.pop() !== CLOSERS[ch]) return false;
    }
  }
  return quote === null && stack.length === 0;
}

/**
 * Turns untrusted LLM output (or cached JSON) into a safe ExtractionSchema.
 * Only selectors and regexes are accepted – never code.
 */
export class SchemaValidator {
  parse(raw: unknown): ExtractionSchema {
    const obj = asRecord(raw);
    if (!obj) throw new SchemaError("Schema must be a JSON object");

    const card = asString(obj["card"])?.trim();
    if (!card) throw new SchemaError('Missing "card" selector');
    this.assertSelector(card, "card");

    const rawFields = asRecord(obj["fields"]);
    if (!rawFields) throw new SchemaError('Missing "fields" object');
    const entries = Object.entries(rawFields);
    if (entries.length === 0 || entries.length > MAX_FIELDS) {
      throw new SchemaError(`"fields" must have 1-${MAX_FIELDS} entries`);
    }

    const fields: Record<string, FieldRule> = {};
    for (const [key, value] of entries) {
      if (!FIELD_KEY.test(key)) throw new SchemaError(`Invalid field name "${key}"`);
      fields[key] = this.parseRule(key, value);
    }
    for (const required of ["name", "price"]) {
      if (!(required in fields)) throw new SchemaError(`Missing required field "${required}"`);
    }
    return { card, fields };
  }

  private parseRule(key: string, value: unknown): FieldRule {
    if (typeof value === "string") {
      this.assertSelector(value, key);
      return { selector: value };
    }
    const obj = asRecord(value);
    const selector = asString(obj?.["selector"]);
    if (obj === null || selector === null) throw new SchemaError(`Field "${key}" needs a selector`);
    if (selector !== "") this.assertSelector(selector, key);

    const attribute = asString(obj["attribute"]) ?? undefined;
    if (attribute !== undefined && !/^[a-zA-Z][\w:-]*$/.test(attribute)) {
      throw new SchemaError(`Field "${key}" has an invalid attribute name`);
    }
    const pattern = asString(obj["pattern"]) ?? undefined;
    if (pattern !== undefined) this.assertPattern(pattern, key);
    return {
      selector,
      ...(attribute !== undefined ? { attribute } : {}),
      ...(pattern !== undefined ? { pattern } : {}),
    };
  }

  /**
   * Runs in the background service worker, which has no DOM, so this is a syntax sanity check only.
   * Real validity is proven when SchemaExtractor runs the selector against the live page.
   */
  private assertSelector(selector: string, where: string): void {
    if (selector.length > 300) throw new SchemaError(`Selector for "${where}" is too long`);
    if (!looksLikeSelector(selector)) {
      throw new SchemaError(`Invalid CSS selector for "${where}": ${selector}`);
    }
  }

  private assertPattern(pattern: string, where: string): void {
    if (pattern.length > MAX_PATTERN_LEN || NESTED_QUANTIFIER.test(pattern)) {
      throw new SchemaError(`Pattern for "${where}" is too long or unsafe`);
    }
    try {
      new RegExp(pattern);
    } catch {
      throw new SchemaError(`Invalid regex for "${where}"`);
    }
  }
}
