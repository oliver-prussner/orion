import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, numeric, pgEnum, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id } from "./columns";
import { users } from "./core";

// Every AI run, whether through the Claude API or imported from a Claude
// subscription session (D-018), is recorded here (ARCHITECTURE §5 traceability).

export const aiRunOriginEnum = pgEnum("ai_run_origin", ["api", "manual_import"]);
export const aiRunStatusEnum = pgEnum("ai_run_status", ["succeeded", "failed", "invalid_output", "blocked_by_budget"]);

export const aiRuns = pgTable(
  "ai_runs",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    origin: aiRunOriginEnum("origin").notNull(),
    /** Model id, e.g. claude-opus-5-5, or the session description for manual imports. */
    model: text("model").notNull(),
    promptId: text("prompt_id").notNull(),
    promptVersion: integer("prompt_version").notNull(),
    /** Ids of the data and sources the run used. */
    inputRefs: jsonb("input_refs").notNull().default({}),
    /** Validated structured output; null when the run failed. */
    output: jsonb("output"),
    /** Output as received, kept even when it failed validation. */
    rawOutput: text("raw_output"),
    status: aiRunStatusEnum("status").notNull(),
    error: text("error"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    costUsd: numeric("cost_usd").notNull().default("0"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("ai_runs_user_started_idx").on(t.userId, t.startedAt),
    check("ai_runs_non_negative", sql`cost_usd >= 0 and input_tokens >= 0 and output_tokens >= 0 and cache_write_tokens >= 0 and cache_read_tokens >= 0`),
    check("ai_runs_manual_is_free", sql`origin = 'api' or cost_usd = 0`),
    pgPolicy("ai_runs_select_own", { for: "select", to: authenticatedRole, using: sql`${t.userId} = ${authUid}` }),
  ],
);
