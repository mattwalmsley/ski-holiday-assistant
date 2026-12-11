import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { LlmProvider, LlmRequest } from "../src/llm/provider";

export function loadFixture(name: string): Document {
  const html = readFileSync(join(__dirname, "fixtures", name), "utf8");
  return new DOMParser().parseFromString(html, "text/html");
}

/** Scripted LLM: returns the queued replies in order and records the requests. */
export class ScriptedLlm implements LlmProvider {
  readonly id = "scripted";
  readonly requests: LlmRequest[] = [];
  constructor(private readonly replies: string[]) {}

  async complete(request: LlmRequest): Promise<string> {
    this.requests.push(request);
    const next = this.replies.shift();
    if (next === undefined) throw new Error("ScriptedLlm ran out of replies");
    return next;
  }
}

export const GOOD_SCHEMA = {
  card: "article.result-card",
  fields: {
    name: ".result-title",
    location: ".result-location",
    dates: ".result-dates",
    board: ".result-board",
    price: { selector: ".price", pattern: "[£€$]\\s?[\\d,]+" },
    rating: ".score",
  },
};
