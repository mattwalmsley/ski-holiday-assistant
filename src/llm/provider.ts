export interface LlmRequest {
  readonly system: string;
  readonly user: string;
  /** Ask the provider for JSON output where it supports a native mode. */
  readonly json: boolean;
  readonly maxTokens?: number;
}

/** The only thing the rest of the app knows about an LLM. */
export interface LlmProvider {
  readonly id: string;
  complete(request: LlmRequest): Promise<string>;
}

export class LlmError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "LlmError";
  }
}
