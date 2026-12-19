import { and, desc, eq, inArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { auditLog, theses, thesisChecks } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type ThesisCheckRow = typeof thesisChecks.$inferSelect;

export interface NewThesisCheck {
  thesisId: string;
  indicatorKey: string;
  status: ThesisCheckRow["status"];
  value?: string | null;
  period?: string | null;
  source: "statements" | "prices" | "events" | "ledger" | "manual";
  note?: string | null;
}

export class ThesisCheckError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ThesisCheckError";
  }
}

/**
 * Indicator checks on theses (issue #191). Append-only; manual checks are
 * audited. Every query filters by `userId`, and a check may only point at the
 * user's own thesis.
 */
export function thesisChecksRepository(db: Database, userId: string) {
  return {
    async record(checks: readonly NewThesisCheck[], actor: "user" | "system" = "system"): Promise<ThesisCheckRow[]> {
      if (checks.length === 0) return [];
      return db.transaction(async (tx) => {
        const ids = [...new Set(checks.map((c) => c.thesisId))];
        const owned = await tx.select({ id: theses.id }).from(theses).where(and(eq(theses.userId, userId), inArray(theses.id, ids)));
        if (owned.length !== ids.length) throw new ThesisCheckError("Thesis not found.");
        const rows = await tx
          .insert(thesisChecks)
          .values(checks.map((c) => ({ ...c, userId })))
          .returning();
        if (actor === "user") {
          for (const row of rows) {
            await tx.insert(auditLog).values({
              userId,
              actor: "user",
              action: "create",
              entityType: "thesis_checks",
              entityId: row.id,
              after: { thesisId: row.thesisId, indicatorKey: row.indicatorKey, status: row.status, note: row.note },
            });
          }
        }
        return rows;
      });
    },

    /**
     * The newest check of each indicator, per thesis id. Indicators keep a
     * stable id across versions (D-045), so a check recorded against an earlier
     * version of the same security's thesis still counts for the new version.
     */
    async latest(thesisIds: readonly string[]): Promise<Map<string, Map<string, ThesisCheckRow>>> {
      const out = new Map<string, Map<string, ThesisCheckRow>>();
      if (thesisIds.length === 0) return out;
      const wanted = await db
        .select({ id: theses.id, securityId: theses.securityId })
        .from(theses)
        .where(and(eq(theses.userId, userId), inArray(theses.id, [...thesisIds])));
      if (wanted.length === 0) return out;
      const rows = await db
        .select({ check: thesisChecks, securityId: theses.securityId })
        .from(thesisChecks)
        .innerJoin(theses, eq(theses.id, thesisChecks.thesisId))
        .where(and(eq(thesisChecks.userId, userId), inArray(theses.securityId, [...new Set(wanted.map((w) => w.securityId))])))
        .orderBy(desc(thesisChecks.checkedAt), desc(thesisChecks.id));
      const bySecurity = new Map<string, Map<string, ThesisCheckRow>>();
      for (const { check, securityId } of rows) {
        const byKey = bySecurity.get(securityId) ?? new Map<string, ThesisCheckRow>();
        if (!byKey.has(check.indicatorKey)) byKey.set(check.indicatorKey, check);
        bySecurity.set(securityId, byKey);
      }
      for (const w of wanted) {
        const byKey = bySecurity.get(w.securityId);
        if (byKey) out.set(w.id, byKey);
      }
      return out;
    },
    /** Every check of one thesis, newest first. */
    async history(thesisId: string, limit = 200): Promise<ThesisCheckRow[]> {
      return db
        .select()
        .from(thesisChecks)
        .where(and(eq(thesisChecks.userId, userId), eq(thesisChecks.thesisId, thesisId)))
        .orderBy(desc(thesisChecks.checkedAt))
        .limit(limit);
    },
  };
}

export type ThesisChecksRepository = ReturnType<typeof thesisChecksRepository>;

export interface ThesisEvaluationTarget {
  readonly userId: string;
  readonly thesisId: string;
  readonly securityId: string;
  readonly pillars: unknown;
}

/**
 * Every user's current thesis per security that has a metric indicator, for
 * the daily evaluation job (system level, like the other jobs' target queries).
 */
export async function thesisEvaluationTargets(db: Database): Promise<ThesisEvaluationTarget[]> {
  const rows = await db
    .select({ userId: theses.userId, thesisId: theses.id, securityId: theses.securityId, pillars: theses.pillars })
    .from(theses)
    .orderBy(theses.userId, theses.securityId, desc(theses.versionNumber));
  const current = new Map<string, ThesisEvaluationTarget>();
  for (const r of rows) if (!current.has(`${r.userId}:${r.securityId}`)) current.set(`${r.userId}:${r.securityId}`, r);
  // Only the current version counts, and only when it has something Orion can check.
  return [...current.values()].filter((t) => JSON.stringify(t.pillars).includes('"kind":"metric"'));
}
