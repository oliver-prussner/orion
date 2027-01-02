import { and, count, countDistinct, desc, gte, isNull, max, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { fxRatesDaily, jobs, pricesDaily, providerResponses } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** Part names for all per-company steps of a job together, and for a job that reports on itself. */
export const EVERY_COMPANY = "every-company";
export const WHOLE_JOB = "whole-job";

/** One source inside a job that has failed every time since it last worked. */
export interface FailingPart {
  readonly type: string;
  /** The step's name, `EVERY_COMPANY` or `WHOLE_JOB`. */
  readonly part: string;
  readonly failures: number;
  readonly firstFailureAt: Date;
  readonly lastFailureAt: Date;
  /** Null when it has not worked in the history read. */
  readonly lastOkAt: Date | null;
  readonly reason: string | null;
}

/** What one provider has put in a reference store. Dates are plain dates; times are UTC. */
export interface StoreStatus {
  provider: string;
  rows: number;
  /** Distinct currency pairs (FX) or securities (prices). */
  series: number;
  latestDate: string | null;
  lastRetrievedAt: Date | null;
}

export interface RawResponseStatus {
  provider: string;
  responses: number;
  lastRetrievedAt: Date | null;
}

export interface JobRun {
  type: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  attempts: number;
  lastError: string | null;
  finishedAt: Date | null;
  createdAt: Date;
}

export interface JobOutcomes {
  type: string;
  lastSuccessAt: Date | null;
  lastFailureAt: Date | null;
}

export interface JobStatus {
  type: string;
  status: string;
  attempts: number;
  lastError: string | null;
  finishedAt: Date | null;
  createdAt: Date;
}

/**
 * Read-only summary of the shared reference data (prices, FX, raw provider
 * responses) and of the scheduled system jobs that fill it. No user data:
 * these stores are shared by all users and written only by server jobs.
 */
export function dataStatusRepository(db: Database) {
  return {
    async fxRates(): Promise<StoreStatus[]> {
      const rows = await db
        .select({
          provider: fxRatesDaily.provider,
          rows: count(),
          series: countDistinct(sql`(${fxRatesDaily.base}, ${fxRatesDaily.quote})`),
          latestDate: max(fxRatesDaily.date),
          lastRetrievedAt: max(fxRatesDaily.retrievedAt),
        })
        .from(fxRatesDaily)
        .groupBy(fxRatesDaily.provider)
        .orderBy(fxRatesDaily.provider);
      return rows.map((r) => ({ ...r, latestDate: r.latestDate ?? null, lastRetrievedAt: r.lastRetrievedAt ?? null }));
    },

    async prices(): Promise<StoreStatus[]> {
      const rows = await db
        .select({
          provider: pricesDaily.provider,
          rows: count(),
          series: countDistinct(pricesDaily.securityId),
          latestDate: max(pricesDaily.date),
          lastRetrievedAt: max(pricesDaily.retrievedAt),
        })
        .from(pricesDaily)
        .groupBy(pricesDaily.provider)
        .orderBy(pricesDaily.provider);
      return rows.map((r) => ({ ...r, latestDate: r.latestDate ?? null, lastRetrievedAt: r.lastRetrievedAt ?? null }));
    },

    async rawResponses(): Promise<RawResponseStatus[]> {
      const rows = await db
        .select({ provider: providerResponses.provider, responses: count(), lastRetrievedAt: max(providerResponses.retrievedAt) })
        .from(providerResponses)
        .groupBy(providerResponses.provider)
        .orderBy(providerResponses.provider);
      return rows.map((r) => ({ ...r, lastRetrievedAt: r.lastRetrievedAt ?? null }));
    },

    /** Size of the whole database in bytes, indexes included: what the host's storage limit counts. */
    async databaseBytes(): Promise<number> {
      const result = await db.execute(sql`select pg_database_size(current_database())::text as bytes`);
      const rows = (Array.isArray(result) ? result : (result as unknown as { rows: unknown[] }).rows) as { bytes: string }[];
      return Number(rows[0]!.bytes);
    },

    /** The most recent system job (not started by a user) of each type. */
    async latestSystemJobs(): Promise<JobStatus[]> {
      const rows = await db
        .selectDistinctOn([jobs.type], {
          type: jobs.type,
          status: jobs.status,
          attempts: jobs.attempts,
          lastError: jobs.lastError,
          finishedAt: jobs.finishedAt,
          createdAt: jobs.createdAt,
        })
        .from(jobs)
        .where(isNull(jobs.userId))
        .orderBy(jobs.type, desc(jobs.createdAt));
      return rows;
    },

    /** System job runs created since `since`, newest first (job health, src/core/jobs/health.ts). */
    async systemJobRuns(since: Date): Promise<JobRun[]> {
      return db
        .select({
          type: jobs.type,
          status: jobs.status,
          attempts: jobs.attempts,
          lastError: jobs.lastError,
          finishedAt: jobs.finishedAt,
          createdAt: jobs.createdAt,
        })
        .from(jobs)
        .where(and(isNull(jobs.userId), gte(jobs.createdAt, since)))
        .orderBy(desc(jobs.createdAt));
    },

    /** When each system job type last succeeded and last failed, over all history. */
    async systemJobOutcomes(): Promise<JobOutcomes[]> {
      const rows = await db
        .select({
          type: jobs.type,
          lastSuccessAt: sql<Date | null>`max(${jobs.finishedAt}) filter (where ${jobs.status} = 'succeeded')`.mapWith(jobs.finishedAt),
          lastFailureAt: sql<Date | null>`max(${jobs.finishedAt}) filter (where ${jobs.status} = 'failed')`.mapWith(jobs.finishedAt),
        })
        .from(jobs)
        .where(isNull(jobs.userId))
        .groupBy(jobs.type)
        .orderBy(jobs.type);
      return rows.map((r) => ({ type: r.type, lastSuccessAt: r.lastSuccessAt ?? null, lastFailureAt: r.lastFailureAt ?? null }));
    },

    /**
     * Parts of system jobs that answered "failed" every time since they last
     * worked. A job counts as succeeded when one of its sources is down, so its
     * steps say more than its status. Steps with a stable name ("abs:cpi") are
     * their own part; per-company steps count together, failing only when all do.
     */
    async failingParts(since: Date): Promise<FailingPart[]> {
      const result = await db.execute<{ type: string; part: string; failures: number; first_failure: string | Date; last_failure: string | Date; last_ok: string | Date | null; reason: string | null }>(sql`
        with answers as (
          select j.type, j.created_at, case when st.step_key ~ '^[a-z-]+(:[a-z-]+)?$' then st.step_key else ${EVERY_COMPANY} end as part, st.result
          from job_steps st join jobs j on j.id = st.job_id
          where j.user_id is null and j.created_at >= ${since.toISOString()}::timestamptz and jsonb_typeof(st.result) = 'object'
          union all
          select type, created_at, ${WHOLE_JOB}, result from jobs
          where user_id is null and created_at >= ${since.toISOString()}::timestamptz and jsonb_typeof(result) = 'object'
        ), marked as (
          select type, part, created_at, result->>'reason' as reason, result->>'status' = 'failed' as failed
          from answers where result->>'status' is not null and result->>'status' <> 'skipped'
        ), ok as (
          select type, part, max(created_at) filter (where not failed) as last_ok from marked group by type, part
        )
        select m.type, m.part, count(*)::int as failures, min(m.created_at) as first_failure, max(m.created_at) as last_failure, ok.last_ok,
          (array_agg(m.reason order by m.created_at desc))[1] as reason
        from marked m join ok on ok.type = m.type and ok.part = m.part
        where m.failed and (ok.last_ok is null or m.created_at > ok.last_ok)
        group by m.type, m.part, ok.last_ok
        order by m.type, m.part`);
      const rows = (Array.isArray(result) ? result : (result as { rows: unknown[] }).rows) as { type: string; part: string; failures: number; first_failure: string | Date; last_failure: string | Date; last_ok: string | Date | null; reason: string | null }[];
      return rows.map((r) => ({
        type: r.type,
        part: r.part,
        failures: Number(r.failures),
        firstFailureAt: new Date(r.first_failure),
        lastFailureAt: new Date(r.last_failure),
        lastOkAt: r.last_ok === null ? null : new Date(r.last_ok),
        reason: r.reason,
      }));
    },
  };
}

export type DataStatusRepository = ReturnType<typeof dataStatusRepository>;
