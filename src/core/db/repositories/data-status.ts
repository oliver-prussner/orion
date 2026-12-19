import { and, count, countDistinct, desc, gte, isNull, max, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { fxRatesDaily, jobs, pricesDaily, providerResponses } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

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
  };
}

export type DataStatusRepository = ReturnType<typeof dataStatusRepository>;
