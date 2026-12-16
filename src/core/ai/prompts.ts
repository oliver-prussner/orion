import type { z } from "zod";

/**
 * A versioned prompt (ARCHITECTURE §5 "prompts are code"). Changing the text or
 * schema means a new version; the id and version are stored on every run and on
 * everything the run produced.
 */
export interface PromptDefinition<Input, Output> {
  readonly id: string;
  readonly version: number;
  readonly model: string;
  readonly maxOutputTokens: number;
  readonly system: string;
  /** Builds the user message from typed input. */
  readonly render: (input: Input) => string;
  /** The structured output Claude must return; validated before anything is stored. */
  readonly outputSchema: z.ZodType<Output>;
}

export function definePrompt<Input, Output>(prompt: PromptDefinition<Input, Output>): PromptDefinition<Input, Output> {
  if (!/^[a-z0-9]+(\.[a-z0-9-]+)*$/.test(prompt.id)) throw new Error(`Invalid prompt id ${prompt.id}`);
  if (!Number.isInteger(prompt.version) || prompt.version < 1) throw new Error(`Prompt ${prompt.id} needs a version of 1 or more`);
  return Object.freeze(prompt);
}
