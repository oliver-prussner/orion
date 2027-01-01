import { and, desc, eq, gte, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { jobRuns, jobs, jobSteps } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type JobRow = typeof jobs.$inferSelect;

export interface EnqueueJob {
  type: string;
  payload?: unknown;
  idempotencyKey?: string;
  userId?: string;
  runAfter?: Date;
  maxAttempts?: number;
}

/**
 * Job queue storage (D-010). Server-only: runs on the server connection, which
 * bypasses row-level security. Jobs are system work, not user data, so this
 * repository does not filter by user; user-facing reads go through RLS.
 */
export function jobsRepository(db: Database) {
  return {
    /** Queues a job. With an idempotency key, returns the existing job instead of a duplicate. */
    async enqueue(job: EnqueueJob): Promise<{ job: JobRow; created: boolean }> {
      const [created] = await db
        .insert(jobs)
        .values({
          type: job.type,
          payload: job.payload ?? {},
          idempotencyKey: job.idempotencyKey,
          userId: job.userId,
          runAfter: job.runAfter,
          maxAttempts: job.maxAttempts,
        })
        .onConflictDoNothing({ target: jobs.idempotencyKey })
        .returning();
      if (created) return { job: created, created: true };
      const [existing] = await db.select().from(jobs).where(eq(jobs.idempotencyKey, job.idempotencyKey!));
      if (!existing) throw new Error(`Job with idempotency key ${job.idempotencyKey} vanished`);
      return { job: existing, created: false };
    },

    /**
     * Claims the next due job for `worker`, skipping jobs other workers hold.
     * A running job whose lock is older than `staleAfterMs` is treated as abandoned
     * (its worker timed out) and claimed again.
     */
    async claimNext(worker: string, now: Date, staleAfterMs: number): Promise<JobRow | null> {
      const staleBefore = new Date(now.getTime() - staleAfterMs);
      const result = await db.execute<{ id: string }>(sql`
        update ${jobs} set status = 'running', locked_at = ${now}, locked_by = ${worker}, attempts = attempts + 1
        where id = (
          select id from ${jobs}
          where (status = 'queued' and run_after <= ${now})
             or (status = 'running' and locked_at < ${staleBefore})
          order by run_after, created_at
          for update skip locked
          limit 1
        )
        returning id`);
      const rows = (Array.isArray(result) ? result : (result as { rows: { id: string }[] }).rows) as { id: string }[];
      const claimedId = rows[0]?.id;
      if (!claimedId) return null;
      const [job] = await db.select().from(jobs).where(eq(jobs.id, claimedId));
      return job ?? null;
    },

    async startRun(jobId: string, attempt: number, worker: string, startedAt: Date) {
      const [run] = await db.insert(jobRuns).values({ jobId, attempt, worker, startedAt, status: "running" }).returning();
      return run!;
    },

    async finishRun(runId: string, status: "succeeded" | "failed" | "retrying", finishedAt: Date, error?: string) {
      await db.update(jobRuns).set({ status, finishedAt, error }).where(eq(jobRuns.id, runId));
    },

    async markSucceeded(jobId: string, result: unknown, now: Date) {
      await db
        .update(jobs)
        .set({ status: "succeeded", result: result ?? null, finishedAt: now, lockedAt: null, lockedBy: null, lastError: null })
        .where(eq(jobs.id, jobId));
    },

    async markForRetry(jobId: string, error: string, runAfter: Date) {
      await db
        .update(jobs)
        .set({ status: "queued", lastError: error, runAfter, lockedAt: null, lockedBy: null })
        .where(eq(jobs.id, jobId));
    },

    async markFailed(jobId: string, error: string, now: Date) {
      await db
        .update(jobs)
        .set({ status: "failed", lastError: error, finishedAt: now, lockedAt: null, lockedBy: null })
        .where(eq(jobs.id, jobId));
    },

    async findStep(jobId: string, stepKey: string) {
      const [step] = await db
        .select()
        .from(jobSteps)
        .where(and(eq(jobSteps.jobId, jobId), eq(jobSteps.stepKey, stepKey)));
      return step ?? null;
    },

    async saveStep(jobId: string, stepKey: string, result: unknown) {
      await db.insert(jobSteps).values({ jobId, stepKey, result: result ?? null }).onConflictDoNothing();
    },

    /** Text under `key` in the newest successful result of this type that has it, e.g. how far a sync had read. */
    async latestResultText(type: string, key: string): Promise<string | null> {
      const [row] = await db
        .select({ value: sql<string | null>`${jobs.result} ->> ${key}::text` })
        .from(jobs)
        .where(and(eq(jobs.type, type), eq(jobs.status, "succeeded"), sql`${jobs.result} ->> ${key}::text is not null`))
        .orderBy(desc(jobs.finishedAt))
        .limit(1);
      return row?.value ?? null;
    },

    /** Results of this type's successful runs that finished since `since`, newest first. */
    async resultsSince(type: string, since: Date): Promise<unknown[]> {
      const rows = await db
        .select({ result: jobs.result })
        .from(jobs)
        .where(and(eq(jobs.type, type), eq(jobs.status, "succeeded"), gte(jobs.finishedAt, since)))
        .orderBy(desc(jobs.finishedAt))
        .limit(200);
      return rows.map((r) => r.result);
    },

    async get(jobId: string) {
      const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId));
      return job ?? null;
    },

    async runsFor(jobId: string) {
      return db.select().from(jobRuns).where(eq(jobRuns.jobId, jobId)).orderBy(jobRuns.attempt);
    },
  };
}

export type JobsRepository = ReturnType<typeof jobsRepository>;
