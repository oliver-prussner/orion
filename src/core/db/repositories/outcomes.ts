import { and, desc, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { currency, plainDate, toDecimal, type CurrencyCode, type Decimal, type PlainDate } from "@/core/finance";
import { OUTCOME_METRICS, type ObservedOutcome, type OutcomeMetric } from "@/core/valuation/outcomes";
import * as schema from "../schema";
import { auditLog, outcomes, securities } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface StoredOutcome {
  readonly id: string;
  readonly securityId: string;
  readonly fiscalPeriod: string;
  readonly periodEnd: PlainDate;
  readonly metric: OutcomeMetric;
  readonly value: Decimal;
  readonly currency: CurrencyCode;
  readonly source: "statements" | "manual";
  readonly sourceDetail: string;
  readonly recordedAt: Date;
}

export class OutcomeInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OutcomeInputError";
  }
}

function toStored(r: typeof outcomes.$inferSelect): StoredOutcome {
  return {
    id: r.id,
    securityId: r.securityId,
    fiscalPeriod: r.fiscalPeriod,
    periodEnd: plainDate(r.periodEnd),
    metric: r.metric as OutcomeMetric,
    value: toDecimal(r.value),
    currency: currency(r.currency),
    source: r.source,
    sourceDetail: r.sourceDetail,
    recordedAt: r.recordedAt,
  };
}

const key = (o: { fiscalPeriod: string; metric: string }) => `${o.fiscalPeriod}|${o.metric}`;

/**
 * Observed outcomes for one user (issue #97). Rows are immutable; the newest row
 * for a period and metric is the current value, older rows stay as history.
 * Every insert writes an audit entry. Every query filters by `userId`.
 */
export function outcomesRepository(db: Database, userId: string) {
  async function all(securityId: string): Promise<StoredOutcome[]> {
    const rows = await db
      .select()
      .from(outcomes)
      .where(and(eq(outcomes.userId, userId), eq(outcomes.securityId, securityId)))
      .orderBy(desc(outcomes.recordedAt), desc(outcomes.id));
    return rows.map(toStored);
  }

  async function insert(securityId: string, rows: (ObservedOutcome & { source: "statements" | "manual" })[]): Promise<StoredOutcome[]> {
    if (rows.length === 0) return [];
    return db.transaction(async (tx) => {
      const [exists] = await tx.select({ id: securities.id }).from(securities).where(eq(securities.id, securityId));
      if (!exists) throw new OutcomeInputError("That security is not in the security master.");
      const saved = await tx
        .insert(outcomes)
        .values(
          rows.map((r) => ({
            userId,
            securityId,
            fiscalPeriod: r.fiscalPeriod,
            periodEnd: r.periodEnd,
            metric: r.metric,
            value: r.value.toString(),
            currency: r.currency,
            source: r.source,
            sourceDetail: r.sourceDetail,
          })),
        )
        .returning();
      await tx.insert(auditLog).values(
        saved.map((s) => ({
          userId,
          actor: "user" as const,
          action: "create" as const,
          entityType: "outcomes",
          entityId: s.id,
          after: { securityId, fiscalPeriod: s.fiscalPeriod, metric: s.metric, value: s.value, currency: s.currency, source: s.source },
        })),
      );
      return saved.map(toStored);
    });
  }

  return {
    /** The current value of each period and metric, newest period first. */
    async current(securityId: string): Promise<StoredOutcome[]> {
      const seen = new Set<string>();
      return (await all(securityId))
        .filter((o) => !seen.has(key(o)) && seen.add(key(o)))
        .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd) || OUTCOME_METRICS.indexOf(a.metric) - OUTCOME_METRICS.indexOf(b.metric));
    },

    /** Every recorded row, newest first, including superseded ones. */
    history: all,

    /**
     * Records reported results drawn from stored statements. Only new or changed
     * values are written, so running it again after a statement sync is safe.
     */
    async recordFromStatements(securityId: string, observed: readonly ObservedOutcome[]): Promise<StoredOutcome[]> {
      const currentByKey = new Map((await this.current(securityId)).map((o) => [key(o), o]));
      const changed = observed.filter((o) => {
        const now = currentByKey.get(key(o));
        return !now || !now.value.equals(o.value) || now.currency !== o.currency;
      });
      return insert(securityId, changed.map((o) => ({ ...o, source: "statements" as const })));
    },

    /** Records one result typed by ollie (for example from an annual report), or corrects an earlier one. */
    async recordManual(securityId: string, outcome: ObservedOutcome): Promise<StoredOutcome> {
      if (!OUTCOME_METRICS.includes(outcome.metric)) throw new OutcomeInputError("Unknown metric.");
      if (outcome.sourceDetail.trim().length === 0) throw new OutcomeInputError("Say where the figure comes from.");
      const [saved] = await insert(securityId, [{ ...outcome, sourceDetail: outcome.sourceDetail.trim(), source: "manual" }]);
      return saved!;
    },
  };
}

export type OutcomesRepository = ReturnType<typeof outcomesRepository>;
