import { and, desc, eq, lte } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { ValuationError } from "@/core/finance";
import { parseValuationInputs, runValuation, wrongUnitProblem, type ValuationInputs, type ValuationOutputs } from "@/core/valuation/inputs";
import * as schema from "../schema";
import { auditLog, valuationDrafts, valuationVersions } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface ValuationDraft {
  readonly id: string;
  readonly securityId: string;
  readonly inputs: ValuationInputs;
  readonly notes: string | null;
  readonly source: string;
  readonly status: "pending" | "used" | "discarded";
  readonly usedVersionId: string | null;
  readonly createdAt: Date;
  readonly decidedAt: Date | null;
}

export interface NewValuationDraft {
  readonly securityId: string;
  readonly inputs: ValuationInputs;
  readonly notes?: string | null;
  readonly source: string;
}

const toDraft = (row: typeof valuationDrafts.$inferSelect): ValuationDraft => ({
  id: row.id,
  securityId: row.securityId,
  inputs: parseValuationInputs(row.inputs),
  notes: row.notes,
  source: row.source,
  status: row.status,
  usedVersionId: row.usedVersionId,
  createdAt: row.createdAt,
  decidedAt: row.decidedAt,
});

/**
 * Proposed DCF inputs waiting for ollie (issue #249, D-035). The connector
 * creates drafts; only ollie turns one into a valuation version (through the
 * form, as their own) or discards it. Every change is audited.
 */
export function valuationDraftsRepository(db: Database, userId: string) {
  type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
  /** Sets aside the company's other waiting drafts made up to `upTo`: only the newest counts (D-129). */
  const setAsideOlder = async (tx: Tx, securityId: string, upTo: Date, at: Date) => {
    const replaced = await tx
      .update(valuationDrafts)
      .set({ status: "discarded", decidedAt: at })
      .where(and(eq(valuationDrafts.userId, userId), eq(valuationDrafts.securityId, securityId), eq(valuationDrafts.status, "pending"), lte(valuationDrafts.createdAt, upTo)))
      .returning({ id: valuationDrafts.id });
    for (const r of replaced)
      await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "valuation_drafts", entityId: r.id, before: { status: "pending" }, after: { status: "discarded", replacedByNewer: true } });
  };

  return {
    /** Checks the inputs value cleanly (throws ValuationError otherwise), then stores the draft in place of one still waiting for the same company. */
    async create(input: NewValuationDraft): Promise<{ draft: ValuationDraft; outputs: ValuationOutputs }> {
      const inputs = parseValuationInputs(input.inputs);
      const outputs = runValuation(inputs);
      const wrongUnit = wrongUnitProblem(inputs, outputs);
      if (wrongUnit) throw new ValuationError(wrongUnit);
      const draft = await db.transaction(async (tx) => {
        const at = new Date();
        await setAsideOlder(tx, input.securityId, at, at);
        const [row] = await tx
          .insert(valuationDrafts)
          .values({ userId, securityId: input.securityId, inputs, notes: input.notes ?? null, source: input.source })
          .returning();
        await tx.insert(auditLog).values({
          userId,
          actor: "user",
          action: "create",
          entityType: "valuation_drafts",
          entityId: row!.id,
          after: { securityId: input.securityId, source: input.source, baseValuePerShare: outputs.scenarios.base.valuePerShare },
        });
        return toDraft(row!);
      });
      return { draft, outputs };
    },

    async get(id: string): Promise<ValuationDraft | null> {
      const [row] = await db.select().from(valuationDrafts).where(and(eq(valuationDrafts.userId, userId), eq(valuationDrafts.id, id)));
      return row ? toDraft(row) : null;
    },

    /** Each company's newest draft waiting for a decision, newest first; for one security when given. */
    async pending(securityId?: string): Promise<ValuationDraft[]> {
      const rows = await db
        .selectDistinctOn([valuationDrafts.securityId])
        .from(valuationDrafts)
        .where(and(eq(valuationDrafts.userId, userId), eq(valuationDrafts.status, "pending"), securityId ? eq(valuationDrafts.securityId, securityId) : undefined))
        .orderBy(valuationDrafts.securityId, desc(valuationDrafts.createdAt));
      return rows.map(toDraft).sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime());
    },

    /** Links a pending draft to the version ollie saved from it. False when it was not pending or the version is not theirs. */
    async markUsed(id: string, versionId: string, at: Date = new Date()): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [version] = await tx
          .select({ id: valuationVersions.id, securityId: valuationVersions.securityId })
          .from(valuationVersions)
          .where(and(eq(valuationVersions.userId, userId), eq(valuationVersions.id, versionId)));
        if (!version) return false;
        const [row] = await tx
          .update(valuationDrafts)
          .set({ status: "used", usedVersionId: versionId, decidedAt: at })
          .where(and(eq(valuationDrafts.userId, userId), eq(valuationDrafts.id, id), eq(valuationDrafts.status, "pending"), eq(valuationDrafts.securityId, version.securityId)))
          .returning();
        if (!row) return false;
        await setAsideOlder(tx, row.securityId, row.createdAt, at);
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "valuation_drafts", entityId: id, before: { status: "pending" }, after: { status: "used", versionId } });
        return true;
      });
    },

    /** `withdrawn`: the proposer's reason, when Claude takes its own draft back instead of ollie discarding it. */
    async discard(id: string, at: Date = new Date(), withdrawn?: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(valuationDrafts)
          .set({ status: "discarded", decidedAt: at })
          .where(and(eq(valuationDrafts.userId, userId), eq(valuationDrafts.id, id), eq(valuationDrafts.status, "pending")))
          .returning();
        if (!row) return false;
        await setAsideOlder(tx, row.securityId, row.createdAt, at);
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "valuation_drafts", entityId: id, before: { status: "pending" }, after: { status: "discarded", ...(withdrawn ? { withdrawnByProposer: withdrawn } : {}) } });
        return true;
      });
    },
  };
}

export type ValuationDraftsRepository = ReturnType<typeof valuationDraftsRepository>;
