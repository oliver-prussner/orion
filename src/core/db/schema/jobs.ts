import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id, timestamps } from "./columns";
import { users } from "./core";

// Background work (D-010, ARCHITECTURE §7). Jobs are written and run by server
// code only; a signed-in user may read the jobs they started.

export const jobStatusEnum = pgEnum("job_status", ["queued", "running", "succeeded", "failed", "cancelled"]);
export const jobRunStatusEnum = pgEnum("job_run_status", ["running", "succeeded", "failed", "retrying"]);

export const jobs = pgTable(
  "jobs",
  {
    id: id(),
    /** Handler name, e.g. "market.nightly-sync". */
    type: text("type").notNull(),
    payload: jsonb("payload").notNull().default({}),
    status: jobStatusEnum("status").notNull().default("queued"),
    /** Prevents the same logical job being queued twice, e.g. "market.nightly-sync:2026-12-16". */
    idempotencyKey: text("idempotency_key"),
    /** Null for system jobs; set when a user started the job. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    runAfter: timestamp("run_after", { withTimezone: true }).notNull().defaultNow(),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: text("locked_by"),
    result: jsonb("result"),
    lastError: text("last_error"),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("jobs_idempotency_key_uq").on(t.idempotencyKey),
    index("jobs_queue_idx").on(t.status, t.runAfter),
    check("jobs_attempts", sql`attempts >= 0 and max_attempts >= 1`),
    pgPolicy("jobs_select_own", { for: "select", to: authenticatedRole, using: sql`${t.userId} = ${authUid}` }),
  ],
);

/** Completed steps of a job. A retried job skips steps already recorded here. */
export const jobSteps = pgTable(
  "job_steps",
  {
    id: id(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    stepKey: text("step_key").notNull(),
    result: jsonb("result"),
    completedAt: timestamp("completed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("job_steps_job_step_uq").on(t.jobId, t.stepKey)],
).enableRLS();

/** One row per attempt: the run history shown in the Automations module. */
export const jobRuns = pgTable(
  "job_runs",
  {
    id: id(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    attempt: integer("attempt").notNull(),
    status: jobRunStatusEnum("status").notNull(),
    worker: text("worker").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    error: text("error"),
  },
  (t) => [
    index("job_runs_job_idx").on(t.jobId, t.attempt),
    pgPolicy("job_runs_select_own", {
      for: "select",
      to: authenticatedRole,
      using: sql`exists (select 1 from jobs j where j.id = ${t.jobId} and j.user_id = ${authUid})`,
    }),
  ],
);
