import { and, desc, eq, max } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { currency, plainDate, toDecimal, ValuationError, type CurrencyCode, type Decimal, type PlainDate } from "@/core/finance";
import { comparablesResultJson, parseComparablesInputs, runComparables, type ComparablesInputs } from "@/core/valuation/comparables-inputs";
import * as schema from "../schema";
import { auditLog, comparablesVersions } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface ComparablesVersion {
  readonly id: string;
  readonly securityId: string;
  readonly versionNumber: number;
  readonly asOf: PlainDate;
  readonly currency: CurrencyCode;
  readonly low: Decimal;
  readonly mid: Decimal;
  readonly high: Decimal;
  readonly multiplesUsed: number;
  readonly inputs: ComparablesInputs;
  /** The finance library's ComparablesResult as JSON (decimals as strings). */
  readonly outputs: Record<string, unknown>;
  readonly notes: string | null;
  readonly changeSummary: string | null;
  readonly createdAt: Date;
}

export class ComparablesVersionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ComparablesVersionError";
  }
}

function toVersion(v: typeof comparablesVersions.$inferSelect): ComparablesVersion {
  return {
    id: v.id,
    securityId: v.securityId,
    versionNumber: v.versionNumber,
    asOf: plainDate(v.asOf),
    currency: currency(v.currency),
    low: toDecimal(v.lowValuePerShare),
    mid: toDecimal(v.midValuePerShare),
    high: toDecimal(v.highValuePerShare),
    multiplesUsed: v.multiplesUsed,
    inputs: parseComparablesInputs(v.inputs),
    outputs: v.outputs as Record<string, unknown>,
    notes: v.notes,
    changeSummary: v.changeSummary,
    createdAt: v.createdAt,
  };
}

/**
 * Comparable-company valuation versions for one user (issue #91). Saving re-runs
 * the finance library on the snapshot, so stored outputs always match inputs.
 * Versions are immutable (database trigger). Every query filters by `userId`.
 */
export function comparablesVersionsRepository(db: Database, userId: string) {
  return {
    async saveVersion(input: { securityId: string; asOf: PlainDate; inputs: ComparablesInputs; notes?: string | null; changeSummary?: string | null }, actor: "user" | "automation" = "user"): Promise<ComparablesVersion> {
      const inputs = parseComparablesInputs(input.inputs);
      if (inputs.target.companyId !== input.securityId) throw new ComparablesVersionError("The snapshot is for a different company.");
      const result = runComparables(inputs);
      if (!result.range) throw new ValuationError("No multiple has enough comparable peers yet, so there is no value to save.");
      const range = result.range;
      const row = await db.transaction(async (tx) => {
        const [{ latest } = { latest: null }] = await tx
          .select({ latest: max(comparablesVersions.versionNumber) })
          .from(comparablesVersions)
          .where(and(eq(comparablesVersions.userId, userId), eq(comparablesVersions.securityId, input.securityId)));
        const versionNumber = (latest ?? 0) + 1;
        const changeSummary = input.changeSummary?.trim() || null;
        if (versionNumber > 1 && !changeSummary) throw new ComparablesVersionError("Say what changed since the previous comparables version.");
        const [saved] = await tx
          .insert(comparablesVersions)
          .values({
            userId,
            securityId: input.securityId,
            versionNumber,
            asOf: input.asOf,
            currency: result.currency,
            lowValuePerShare: range.low.toString(),
            midValuePerShare: range.mid.toString(),
            highValuePerShare: range.high.toString(),
            multiplesUsed: range.multiplesUsed,
            inputs,
            outputs: comparablesResultJson(result),
            notes: input.notes?.trim() || null,
            changeSummary,
          })
          .returning();
        await tx.insert(auditLog).values({
          userId,
          actor,
          action: "create",
          entityType: "comparables_versions",
          entityId: saved!.id,
          after: { securityId: saved!.securityId, versionNumber, asOf: saved!.asOf, midValuePerShare: saved!.midValuePerShare, currency: saved!.currency, peers: inputs.peers.length },
        });
        return saved!;
      });
      return toVersion(row);
    },

    /** Every comparables version for one security, newest first. */
    async listVersions(securityId: string): Promise<ComparablesVersion[]> {
      const rows = await db
        .select()
        .from(comparablesVersions)
        .where(and(eq(comparablesVersions.userId, userId), eq(comparablesVersions.securityId, securityId)))
        .orderBy(desc(comparablesVersions.versionNumber));
      return rows.map(toVersion);
    },
  };
}

export type ComparablesVersionsRepository = ReturnType<typeof comparablesVersionsRepository>;
