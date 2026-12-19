import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { z } from "zod";
import type * as schema from "@/core/db/schema";

export type ToolDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;

/** Who is calling and where Orion lives. Built only from a verified token (D-031). */
export interface ToolContext {
  readonly db: ToolDatabase;
  readonly userId: string;
  /** Orion's public origin, for links back to its pages, e.g. https://orion-wmoa.vercel.app */
  readonly origin: string;
  readonly now: Date;
}

/**
 * One capability Orion offers an AI (ARCHITECTURE §12.5). The same definitions
 * serve the Orion connector now and API-driven runs later. Tools read the
 * caller's data and write only drafts: never transactions, never published
 * versions.
 */
export interface OrionTool<Input extends z.ZodObject = z.ZodObject> {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly input: Input;
  /** True when the tool changes nothing. */
  readonly readOnly: boolean;
  run(ctx: ToolContext, input: z.infer<Input>): Promise<unknown>;
}

export function defineTool<Input extends z.ZodObject>(tool: OrionTool<Input>): OrionTool<Input> {
  return tool;
}

/** A problem the caller can fix (unknown security, bad file). Shown to the AI as is. */
export class ToolInputError extends Error {
  constructor(
    message: string,
    readonly problems: readonly string[] = [],
  ) {
    super(message);
    this.name = "ToolInputError";
  }
}
