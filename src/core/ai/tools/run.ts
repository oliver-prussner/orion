
import { toPlain } from "./plain";
import { ToolInputError, type OrionTool, type ToolContext } from "./types";

export type ToolOutcome = { ok: true; result: unknown } | { ok: false; message: string; problems: readonly string[] };

/**
 * Validates a tool's input and runs it. Input the caller can fix comes back as
 * a plain message; anything else is logged and reported without internals.
 */
export async function runTool(tool: OrionTool, ctx: ToolContext, rawInput: unknown): Promise<ToolOutcome> {
  const parsed = tool.input.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return { ok: false, message: "The input is not valid.", problems: parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`) };
  }
  try {
    return { ok: true, result: toPlain(await tool.run(ctx, parsed.data)) };
  } catch (error) {
    if (error instanceof ToolInputError) return { ok: false, message: error.message, problems: error.problems };
    console.error(`Orion tool ${tool.name} failed:`, error);
    return { ok: false, message: "Orion could not complete that request. Nothing was changed.", problems: [] };
  }
}

/** Text the AI reads for an outcome. */
export function outcomeText(outcome: ToolOutcome): string {
  if (outcome.ok) return JSON.stringify(outcome.result, null, 2);
  return [outcome.message, ...outcome.problems.map((p) => `- ${p}`)].join("\n");
}

