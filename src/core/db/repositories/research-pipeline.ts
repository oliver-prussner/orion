import { and, desc, eq, isNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { plainDate, toDecimal, type Decimal } from "@/core/finance";
import { listingKey } from "@/core/research/first-looks";
import type { PriorityScores, ResearchLead, ResearchRun } from "@/core/research/pipeline";
import * as schema from "../schema";
import { auditLog, researchLeads, researchRuns } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** Postgres: the table, or a column of it, does not exist. A screen can go live before its migration is run. */
const NOT_MIGRATED: readonly unknown[] = ["42P01", "42703"];
async function orNone<T>(read: () => Promise<T[]>): Promise<T[]> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof Error && [error, error.cause].some((e) => NOT_MIGRATED.includes((e as { code?: unknown } | undefined)?.code))) return [];
    throw error;
  }
}

export interface RunUsage {
  readonly sessionId: string;
  readonly tokens: number;
  readonly costUsd: Decimal;
}

/** The research pipeline's record (D-182). Leads are only ever added; a run gains only its cost, once. Every query filters by `userId`. */
export function researchPipelineRepository(db: Database, userId: string) {
  return {
    /** Newest first. */
    leads: () =>
      orNone(async (): Promise<ResearchLead[]> => {
        const rows = await db.select().from(researchLeads).where(eq(researchLeads.userId, userId)).orderBy(desc(researchLeads.createdAt), desc(researchLeads.id));
        return rows.map((r) => ({
          ...r,
          recordedOn: plainDate(r.recordedOn),
          eventOn: r.eventOn === null ? null : plainDate(r.eventOn),
          actBy: r.actBy === null ? null : plainDate(r.actBy),
          scores: r.scores as PriorityScores | null,
        }));
      }),

    /** Newest first. */
    runs: () =>
      orNone(async (): Promise<ResearchRun[]> => {
        const rows = await db.select().from(researchRuns).where(eq(researchRuns.userId, userId)).orderBy(desc(researchRuns.startedAt), desc(researchRuns.id));
        return rows.map((r) => ({ ...r, costUsd: r.costUsd === null ? null : toDecimal(r.costUsd) }));
      }),

    async addLeads(leads: readonly ResearchLead[], context: string): Promise<void> {
      if (leads.length === 0) return;
      const now = Date.now();
      await db.transaction(async (tx) => {
        // Each a millisecond apart, so they keep the order they were given in.
        await tx.insert(researchLeads).values(leads.map((l, i) => ({ ...l, userId, createdAt: new Date(now + i) })));
        await tx.insert(auditLog).values({ userId, actor: "system", action: "create", entityType: "research_leads", after: { companies: leads.map((l) => `${listingKey(l)} ${l.stage} ${l.outcome}`) }, context });
      });
    },

    async addRun(run: Omit<ResearchRun, "id" | "tokens" | "costUsd">, context: string): Promise<string> {
      return db.transaction(async (tx) => {
        const [row] = await tx.insert(researchRuns).values({ ...run, userId }).returning({ id: researchRuns.id });
        await tx.insert(auditLog).values({ userId, actor: "system", action: "create", entityType: "research_runs", entityId: row!.id, after: { kind: run.kind, summary: run.summary }, context });
        return row!.id;
      });
    },

    /** Fills in what a session used, where nothing is on record yet. Returns the sessions it was filled in for. */
    async fillUsage(usage: readonly RunUsage[], context: string): Promise<string[]> {
      return db.transaction(async (tx) => {
        const filled: string[] = [];
        for (const u of usage) {
          const rows = await tx
            .update(researchRuns)
            .set({ tokens: u.tokens, costUsd: u.costUsd.toString() })
            .where(and(eq(researchRuns.userId, userId), eq(researchRuns.sessionId, u.sessionId), isNull(researchRuns.tokens)))
            .returning({ id: researchRuns.id });
          for (const r of rows) await tx.insert(auditLog).values({ userId, actor: "system", action: "update", entityType: "research_runs", entityId: r.id, after: { tokens: u.tokens, costUsd: u.costUsd.toString() }, context });
          if (rows.length > 0) filled.push(u.sessionId);
        }
        return filled;
      });
    },
  };
}
