import { z } from "zod";
import type { AiRunsRepository } from "@/core/db/repositories/ai-runs";
import { toDecimal, type Decimal } from "@/core/finance";
import type { ModelClient } from "./client";
import { costUsd } from "./cost";
import type { PromptDefinition } from "./prompts";

/**
 * The AI gateway (ARCHITECTURE §5, CLAUDE.md §4): every Claude run goes through
 * here, is checked against budget caps, has its output validated against the
 * prompt's schema, and is recorded in `ai_runs` whatever the outcome.
 */

export interface AiBudget {
  /** Most a single run may cost in USD (worst case: estimated input plus max output). */
  readonly perRunUsd: Decimal;
  /** Most all runs in a calendar month (UTC) may cost in USD. Zero while D-018 applies. */
  readonly monthlyUsd: Decimal;
}

/** D-018: no API spend approved, so every API run is blocked. */
export const NO_SPEND_BUDGET: AiBudget = { perRunUsd: toDecimal(0), monthlyUsd: toDecimal(0) };

export class AiBudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiBudgetError";
  }
}

export class AiOutputError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "AiOutputError";
  }
}

export type InputRefs = Readonly<Record<string, readonly string[]>>;

function startOfMonthUtc(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

function describe(error: unknown) {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

/** Parses JSON text and validates it against a prompt's output schema. */
export function parseOutput<Output>(prompt: { id: string; version: number; outputSchema: z.ZodType<Output> }, rawOutput: string): Output {
  let json: unknown;
  try {
    json = JSON.parse(rawOutput);
  } catch (error) {
    throw new AiOutputError(`${prompt.id} v${prompt.version}: output is not valid JSON`, { cause: error });
  }
  const result = prompt.outputSchema.safeParse(json);
  if (!result.success) {
    throw new AiOutputError(`${prompt.id} v${prompt.version}: output does not match the schema: ${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export interface RunPromptOptions<Input, Output> {
  readonly prompt: PromptDefinition<Input, Output>;
  readonly input: Input;
  readonly inputRefs?: InputRefs;
  /** Expected input tokens (from token counting), used for the worst-case budget check. */
  readonly estimatedInputTokens: number;
  readonly client: ModelClient;
  readonly runs: AiRunsRepository;
  readonly budget: AiBudget;
  readonly now?: () => Date;
}

export async function runPrompt<Input, Output>(options: RunPromptOptions<Input, Output>): Promise<{ runId: string; output: Output }> {
  const { prompt, runs } = options;
  const now = options.now ?? (() => new Date());
  const startedAt = now();
  const base = {
    origin: "api" as const,
    model: prompt.model,
    promptId: prompt.id,
    promptVersion: prompt.version,
    inputRefs: options.inputRefs ?? {},
    startedAt,
  };

  const worstCase = costUsd(prompt.model, { inputTokens: options.estimatedInputTokens, outputTokens: prompt.maxOutputTokens });
  const spent = toDecimal(await runs.spendSince(startOfMonthUtc(startedAt)));
  const overRun = worstCase.greaterThan(options.budget.perRunUsd);
  const overMonth = spent.plus(worstCase).greaterThan(options.budget.monthlyUsd);
  if (overRun || overMonth) {
    const message = overRun
      ? `Run could cost up to US$${worstCase.toFixed(4)}, above the per-run cap of US$${options.budget.perRunUsd.toFixed(2)}`
      : `Run could cost up to US$${worstCase.toFixed(4)}; US$${spent.toFixed(4)} already spent this month against a cap of US$${options.budget.monthlyUsd.toFixed(2)}`;
    await runs.record({ ...base, status: "blocked_by_budget", error: message, finishedAt: now() });
    throw new AiBudgetError(message);
  }

  let response;
  try {
    response = await options.client.complete({
      model: prompt.model,
      system: prompt.system,
      userMessage: prompt.render(options.input),
      maxOutputTokens: prompt.maxOutputTokens,
      outputJsonSchema: z.toJSONSchema(prompt.outputSchema),
    });
  } catch (error) {
    await runs.record({ ...base, status: "failed", error: describe(error), finishedAt: now() });
    throw error;
  }

  const usage = {
    inputTokens: response.usage.inputTokens,
    outputTokens: response.usage.outputTokens,
    cacheWriteTokens: response.usage.cacheWriteTokens ?? 0,
    cacheReadTokens: response.usage.cacheReadTokens ?? 0,
  };
  const recorded = {
    ...base,
    model: response.model,
    rawOutput: response.rawOutput,
    ...usage,
    costUsd: costUsd(response.model, usage).toFixed(),
  };
  let output: Output;
  try {
    output = parseOutput(prompt, response.rawOutput);
  } catch (error) {
    await runs.record({ ...recorded, status: "invalid_output", error: describe(error), finishedAt: now() });
    throw error;
  }
  const run = await runs.record({ ...recorded, status: "succeeded", output, finishedAt: now() });
  return { runId: run.id, output };
}

/**
 * Imports output produced in a Claude subscription session (D-018) through the
 * same schema validation as API output. Recorded with origin manual_import and
 * zero cost; an invalid file is recorded too, then rejected.
 */
export async function importManualRun<Output>(options: {
  prompt: { id: string; version: number; outputSchema: z.ZodType<Output> };
  rawOutput: string;
  /** Where it came from, e.g. "claude.ai session (Claude Opus 5.5), 2026-12-16". */
  sessionDescription: string;
  inputRefs?: InputRefs;
  runs: AiRunsRepository;
  now?: () => Date;
}): Promise<{ runId: string; output: Output }> {
  const now = options.now ?? (() => new Date());
  const base = {
    origin: "manual_import" as const,
    model: options.sessionDescription,
    promptId: options.prompt.id,
    promptVersion: options.prompt.version,
    inputRefs: options.inputRefs ?? {},
    rawOutput: options.rawOutput,
    startedAt: now(),
  };
  let output: Output;
  try {
    output = parseOutput(options.prompt, options.rawOutput);
  } catch (error) {
    await options.runs.record({ ...base, status: "invalid_output", error: describe(error), finishedAt: now() });
    throw error;
  }
  const run = await options.runs.record({ ...base, status: "succeeded", output, finishedAt: now() });
  return { runId: run.id, output };
}
