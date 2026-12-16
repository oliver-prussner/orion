import type { TokenUsage } from "./cost";

/** What the gateway sends to a model. */
export interface ModelRequest {
  readonly model: string;
  readonly system: string;
  readonly userMessage: string;
  readonly maxOutputTokens: number;
  /** JSON Schema for structured output. */
  readonly outputJsonSchema: unknown;
}

export interface ModelResponse {
  readonly model: string;
  /** The model's structured output as text (JSON), before validation. */
  readonly rawOutput: string;
  readonly usage: TokenUsage;
}

/**
 * The only way the gateway talks to Claude. The Anthropic SDK implementation is
 * added when an API key is approved (D-018); until then the disabled client
 * refuses every call.
 */
export interface ModelClient {
  complete(request: ModelRequest): Promise<ModelResponse>;
}

export class AiDisabledError extends Error {
  constructor() {
    super("Claude API calls are switched off: no API key or spend approved yet (D-018). Use a manual import instead.");
    this.name = "AiDisabledError";
  }
}

export const disabledModelClient: ModelClient = {
  async complete() {
    throw new AiDisabledError();
  },
};
