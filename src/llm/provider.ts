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

/** Why a call failed, in terms the UI can explain without showing the provider's raw JSON. */
export type LlmFailureKind = "busy" | "auth" | "network" | "other";

export function kindForStatus(status: number | undefined): LlmFailureKind {
  if (status === 429 || status === 503 || status === 529) return "busy";
  if (status === 401 || status === 403) return "auth";
  return "other";
}

export class LlmError extends Error {
  readonly kind: LlmFailureKind;
  constructor(message: string, readonly status?: number, kind?: LlmFailureKind) {
    super(message);
    this.name = "LlmError";
    this.kind = kind ?? kindForStatus(status);
  }
}
