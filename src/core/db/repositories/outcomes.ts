import { and, asc, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { currency, outcomesFromStatements, OUTCOME_METRICS, plainDate, toDecimal, type CurrencyCode, type Decimal, type ObservedOutcome, type OutcomeMetric, type PlainDate } from "@/core/finance";
import * as schema from "../schema";
import { auditLog, outcomes } from "../schema";
import { financialStatementsRepository } from "./financial-statements";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export type OutcomeSource =
  | { readonly kind: "statement"; readonly provider: string; readonly retrievedAt: string; readonly reportIds: readonly string[]; readonly lines: Readonly<Record<string, string>> }
  | { readonly kind: "manual"; readonly description: string; readonly url: string | null };

export interface Outcome {
  readonly id: string;
  readonly securityId: string;
  readonly fiscalPeriod: string;
  readonly periodEnd: PlainDate;
  readonly metric: OutcomeMetric;
  readonly value: Decimal;
  readonly currency: CurrencyCode;
  readonly source: OutcomeSource;
  readonly supersedesId: string | null;
  readonly correctionReason: string | null;
  readonly recordedAt: Date;
}

export interface NewManualOutcome {
  readonly securityId: string;
  readonly fiscalPeriod: string;
  readonly periodEnd: PlainDate;
  readonly metric: OutcomeMetric;
  /** Whole units. */
  readonly value: Decimal;
  readonly currency: CurrencyCode;
  /** Where the figure comes from, e.g. "FY2027 annual report, page 12". */
  readonly description: string;
  readonly url?: string | null;
  /** Required when a figure is already recorded for the period and metric. */
  readonly correctionReason?: string | null;
}

export class OutcomeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OutcomeError";
  }
}

const toOutcome = (r: typeof outcomes.$inferSelect): Outcome => ({
  id: r.id,
  securityId: r.securityId,
  fiscalPeriod: r.fiscalPeriod,
  periodEnd: plainDate(r.periodEnd),
  metric: r.metric as OutcomeMetric,
  value: toDecimal(r.value),
  currency: currency(r.currency),
  source: r.source as OutcomeSource,
  supersedesId: r.supersedesId,
  correctionReason: r.correctionReason,
  recordedAt: r.recordedAt,
});

/** The current figure of each chain: rows that no later row supersedes. */
function currentOf(rows: readonly Outcome[]): Outcome[] {
  const superseded = new Set(rows.map((r) => r.supersedesId).filter((id): id is string => id !== null));
  return rows.filter((r) => !superseded.has(r.id));
}

/**
 * Observed outcomes (roadmap C5, issue #97). Recorded apart from forecasts and
 * never edited: a different figure for the same period and metric is stored as
 * a correction of the current one, with its reason, and audited.
 */
export function outcomesRepository(db: Database, userId: string) {
  const history = async (securityId: string): Promise<Outcome[]> =>
    (
      await db
        .select()
        .from(outcomes)
        .where(and(eq(outcomes.userId, userId), eq(outcomes.securityId, securityId)))
        .orderBy(asc(outcomes.periodEnd), asc(outcomes.metric), asc(outcomes.recordedAt))
    ).map(toOutcome);

  async function insert(
    tx: Database,
    input: { securityId: string; fiscalPeriod: string; periodEnd: PlainDate; metric: OutcomeMetric; value: Decimal; currency: CurrencyCode; source: OutcomeSource },
    supersedes: Outcome | null,
    correctionReason: string | null,
    actor: "user" | "system" = "user",
  ): Promise<Outcome> {
    const [row] = await tx
      .insert(outcomes)
      .values({
        userId,
        securityId: input.securityId,
        fiscalPeriod: input.fiscalPeriod.trim(),
        periodEnd: input.periodEnd,
        metric: input.metric,
        value: input.value.toString(),
        currency: input.currency,
        sourceKind: input.source.kind,
        source: input.source,
        supersedesId: supersedes?.id ?? null,
        correctionReason,
      })
      .returning();
    await tx.insert(auditLog).values({
      userId,
      actor,
      action: "create",
      entityType: "outcomes",
      entityId: row!.id,
      before: supersedes ? { id: supersedes.id, value: supersedes.value.toString() } : null,
      after: { securityId: row!.securityId, fiscalPeriod: row!.fiscalPeriod, metric: row!.metric, value: row!.value, currency: row!.currency, sourceKind: row!.sourceKind, correctionReason },
    });
    return toOutcome(row!);
  }

  async function currentFor(tx: Database, securityId: string, periodEnd: PlainDate, metric: OutcomeMetric): Promise<Outcome | null> {
    const rows = (
      await tx
        .select()
        .from(outcomes)
        .where(and(eq(outcomes.userId, userId), eq(outcomes.securityId, securityId), eq(outcomes.periodEnd, periodEnd), eq(outcomes.metric, metric)))
    ).map(toOutcome);
    return currentOf(rows)[0] ?? null;
  }

  return {
    /** Records a figure typed from a source document; a second figure for the same period and metric needs a reason. */
    async recordManual(input: NewManualOutcome): Promise<Outcome> {
      if (!OUTCOME_METRICS.includes(input.metric)) throw new OutcomeError(`Unknown metric ${input.metric}.`);
      const description = input.description.trim();
      if (!description) throw new OutcomeError("Say where the figure comes from.");
      if (!input.fiscalPeriod.trim()) throw new OutcomeError("Give the financial year, e.g. FY2027.");
      return db.transaction(async (tx) => {
        const current = await currentFor(tx, input.securityId, input.periodEnd, input.metric);
        const reason = input.correctionReason?.trim() || null;
        if (current && !reason) throw new OutcomeError(`${input.fiscalPeriod} ${input.metric} is already recorded; give a reason for the correction.`);
        if (!current && reason) throw new OutcomeError("Nothing is recorded for that period yet, so there is nothing to correct.");
        return insert(tx, { ...input, source: { kind: "manual", description, url: input.url?.trim() || null } }, current, reason);
      });
    },

    /**
     * Records annual outcomes from the stored statements of one provider. New
     * periods are added; a figure that differs from the current one (a
     * restatement) is recorded as a correction. Returns the rows written.
     * With `onlyForecast` Orion does it by itself (D-196): only the years asked
     * for, and never over a figure typed by hand or taken from another source.
     */
    async recordFromStatements(securityId: string, provider: string, onlyForecast?: (o: ObservedOutcome) => boolean): Promise<Outcome[]> {
      const statements = await financialStatementsRepository(db).listForSecurity(securityId, { periodLength: "annual", provider });
      const observed = outcomesFromStatements(statements).filter(onlyForecast ?? (() => true));
      return db.transaction(async (tx) => {
        const written: Outcome[] = [];
        for (const o of observed) {
          const current = await currentFor(tx, securityId, o.periodEnd, o.metric);
          if (current && current.value.eq(o.value) && current.currency === o.currency) continue;
          if (onlyForecast && current && (current.source.kind !== "statement" || current.source.provider !== provider)) continue;
          const used = statements.filter((s) => s.periodEnd === o.periodEnd);
          const source: OutcomeSource = {
            kind: "statement",
            provider,
            retrievedAt: used.map((s) => s.retrievedAt.toISOString()).sort().at(-1)!,
            reportIds: used.map((s) => s.id),
            lines: o.lines,
          };
          written.push(await insert(tx, { securityId, ...o, source }, current, current ? `Reported figure changed in ${provider} data (restatement or correction).` : null, onlyForecast ? "system" : "user"));
        }
        return written;
      });
    },

    /** The current figure for each period and metric, oldest period first. */
    async current(securityId: string): Promise<Outcome[]> {
      return currentOf(await history(securityId));
    },

    /** Every record, including superseded ones, oldest period first. */
    history,

    /** Outcomes not yet corrected, for every security, e.g. for retrospectives. */
    async listCurrent(): Promise<Outcome[]> {
      const rows = (await db.select().from(outcomes).where(eq(outcomes.userId, userId)).orderBy(asc(outcomes.periodEnd))).map(toOutcome);
      return currentOf(rows);
    },
  };
}

export type OutcomesRepository = ReturnType<typeof outcomesRepository>;
