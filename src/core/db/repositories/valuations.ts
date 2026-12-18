import { and, desc, eq, max } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { currency, plainDate, toDecimal, type CurrencyCode, type Decimal, type PlainDate } from "@/core/finance";
import { forecastRows, parseValuationInputs, runValuation, type ValuationInputs, type ValuationOutputs } from "@/core/valuation/inputs";
import * as schema from "../schema";
import { auditLog, exchanges, securities, valuationForecasts, valuationVersions } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface ValuationVersion {
  readonly id: string;
  readonly securityId: string;
  readonly ticker: string;
  readonly exchangeCode: string;
  readonly securityName: string;
  readonly versionNumber: number;
  readonly asOf: PlainDate;
  readonly currency: CurrencyCode;
  readonly baseValuePerShare: Decimal;
  readonly lowValuePerShare: Decimal;
  readonly highValuePerShare: Decimal;
  readonly weightedValuePerShare: Decimal | null;
  readonly inputs: ValuationInputs;
  readonly outputs: ValuationOutputs;
  readonly dataSnapshot: Record<string, unknown>;
  readonly notes: string | null;
  readonly changeSummary: string | null;
  readonly createdAt: Date;
}

/** What other modules (Dashboard, Watchlists, Chat) need to compare price with value. */
export interface LatestIntrinsicValue {
  readonly securityId: string;
  readonly versionId: string;
  readonly versionNumber: number;
  /** Base-case value per share. */
  readonly valuePerShare: Decimal;
  readonly low: Decimal;
  readonly high: Decimal;
  readonly currency: CurrencyCode;
  readonly asOf: PlainDate;
}

export interface NewValuationVersion {
  readonly securityId: string;
  readonly asOf: PlainDate;
  readonly inputs: ValuationInputs;
  readonly dataSnapshot: Record<string, unknown>;
  readonly notes?: string | null;
  readonly changeSummary?: string | null;
}

export class ValuationVersionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValuationVersionError";
  }
}

type Row = { version: typeof valuationVersions.$inferSelect; ticker: string; name: string; exchangeCode: string };

function toVersion(r: Row): ValuationVersion {
  const v = r.version;
  return {
    id: v.id,
    securityId: v.securityId,
    ticker: r.ticker,
    exchangeCode: r.exchangeCode,
    securityName: r.name,
    versionNumber: v.versionNumber,
    asOf: plainDate(v.asOf),
    currency: currency(v.currency),
    baseValuePerShare: toDecimal(v.baseValuePerShare),
    lowValuePerShare: toDecimal(v.lowValuePerShare),
    highValuePerShare: toDecimal(v.highValuePerShare),
    weightedValuePerShare: v.weightedValuePerShare === null ? null : toDecimal(v.weightedValuePerShare),
    inputs: parseValuationInputs(v.inputs),
    outputs: v.outputs as ValuationOutputs,
    dataSnapshot: v.dataSnapshot as Record<string, unknown>,
    notes: v.notes,
    changeSummary: v.changeSummary,
    createdAt: v.createdAt,
  };
}

/**
 * Valuation versions for one user (issue #45). Every query filters by `userId`
 * (CLAUDE.md §4). Saving re-runs the deterministic valuation on the inputs, so
 * stored outputs always match the stored inputs; versions are immutable.
 */
export function valuationsRepository(db: Database, userId: string) {
  const select = () =>
    db
      .select({ version: valuationVersions, ticker: securities.ticker, name: securities.name, exchangeCode: exchanges.code })
      .from(valuationVersions)
      .innerJoin(securities, eq(valuationVersions.securityId, securities.id))
      .innerJoin(exchanges, eq(securities.exchangeId, exchanges.id));

  return {
    /** Values the inputs and stores them as the next version for the security, with forecasts and an audit entry. */
    async saveVersion(input: NewValuationVersion): Promise<ValuationVersion> {
      const inputs = parseValuationInputs(input.inputs);
      const outputs = runValuation(inputs);
      const id = await db.transaction(async (tx) => {
        const [{ latest } = { latest: null }] = await tx
          .select({ latest: max(valuationVersions.versionNumber) })
          .from(valuationVersions)
          .where(and(eq(valuationVersions.userId, userId), eq(valuationVersions.securityId, input.securityId)));
        const versionNumber = (latest ?? 0) + 1;
        const changeSummary = input.changeSummary?.trim() || null;
        if (versionNumber > 1 && !changeSummary) throw new ValuationVersionError("Say what changed since the previous version.");
        const [row] = await tx
          .insert(valuationVersions)
          .values({
            userId,
            securityId: input.securityId,
            versionNumber,
            method: "dcf",
            asOf: input.asOf,
            currency: inputs.currency,
            baseValuePerShare: outputs.scenarios.base.valuePerShare,
            lowValuePerShare: outputs.low,
            highValuePerShare: outputs.high,
            weightedValuePerShare: outputs.weightedValuePerShare,
            inputs,
            outputs,
            dataSnapshot: input.dataSnapshot,
            notes: input.notes?.trim() || null,
            changeSummary,
          })
          .returning();
        await tx.insert(valuationForecasts).values(forecastRows(inputs, outputs).map((f) => ({ ...f, userId, versionId: row!.id })));
        await tx.insert(auditLog).values({
          userId,
          actor: "user",
          action: "create",
          entityType: "valuation_versions",
          entityId: row!.id,
          after: { securityId: row!.securityId, versionNumber, asOf: row!.asOf, baseValuePerShare: row!.baseValuePerShare, currency: row!.currency },
        });
        return row!.id;
      });
      return (await this.getVersion(id))!;
    },

    async getVersion(id: string): Promise<ValuationVersion | null> {
      const [row] = await select().where(and(eq(valuationVersions.userId, userId), eq(valuationVersions.id, id)));
      return row ? toVersion(row) : null;
    },

    /** Every version for one security, newest first. */
    async listVersions(securityId: string): Promise<ValuationVersion[]> {
      const rows = await select()
        .where(and(eq(valuationVersions.userId, userId), eq(valuationVersions.securityId, securityId)))
        .orderBy(desc(valuationVersions.versionNumber));
      return rows.map(toVersion);
    },

    /** The newest version of each valued security, newest first. */
    async listLatest(): Promise<ValuationVersion[]> {
      const rows = await select().where(eq(valuationVersions.userId, userId)).orderBy(desc(valuationVersions.createdAt), desc(valuationVersions.versionNumber));
      const seen = new Set<string>();
      return rows.filter((r) => !seen.has(r.version.securityId) && seen.add(r.version.securityId)).map(toVersion);
    },

    /** Latest base-case intrinsic value per security, keyed by security id. */
    async latestIntrinsicValues(securityIds?: readonly string[]): Promise<Map<string, LatestIntrinsicValue>> {
      const rows = await db
        .select({
          securityId: valuationVersions.securityId,
          versionId: valuationVersions.id,
          versionNumber: valuationVersions.versionNumber,
          value: valuationVersions.baseValuePerShare,
          low: valuationVersions.lowValuePerShare,
          high: valuationVersions.highValuePerShare,
          currency: valuationVersions.currency,
          asOf: valuationVersions.asOf,
        })
        .from(valuationVersions)
        .where(eq(valuationVersions.userId, userId))
        .orderBy(desc(valuationVersions.versionNumber));
      const result = new Map<string, LatestIntrinsicValue>();
      for (const r of rows) {
        if (result.has(r.securityId) || (securityIds && !securityIds.includes(r.securityId))) continue;
        result.set(r.securityId, {
          securityId: r.securityId,
          versionId: r.versionId,
          versionNumber: r.versionNumber,
          valuePerShare: toDecimal(r.value),
          low: toDecimal(r.low),
          high: toDecimal(r.high),
          currency: currency(r.currency),
          asOf: plainDate(r.asOf),
        });
      }
      return result;
    },
  };
}

export type ValuationsRepository = ReturnType<typeof valuationsRepository>;
