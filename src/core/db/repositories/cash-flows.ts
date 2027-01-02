import { and, desc, eq, inArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { currency, plainDate, toDecimal, type CurrencyCode, type Decimal, type PlainDate } from "@/core/finance";
import type * as schema from "../schema";
import { auditLog, cashFlowReports } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface CashFlowReportInput {
  readonly securityId: string;
  readonly form: "4C" | "5B";
  readonly quarterEnded: PlainDate;
  readonly currency: CurrencyCode;
  readonly cash: Decimal;
  readonly operating: Decimal;
  readonly investing: Decimal;
  readonly financing: Decimal | null;
  readonly unusedFacilities: Decimal;
  readonly sharesOnIssue: Decimal | null;
  readonly sourceDescription: string;
  readonly sourceUrl: string | null;
}

export interface CashFlowReport extends CashFlowReportInput {
  readonly id: string;
}

export class CashFlowReportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CashFlowReportError";
  }
}

const dec = (v: string | null) => (v === null ? null : toDecimal(v));

function toReport(r: typeof cashFlowReports.$inferSelect): CashFlowReport {
  return {
    id: r.id,
    securityId: r.securityId,
    form: r.form,
    quarterEnded: plainDate(r.quarterEnded),
    currency: currency(r.currency),
    cash: toDecimal(r.cash),
    operating: toDecimal(r.operating),
    investing: toDecimal(r.investing),
    financing: dec(r.financing),
    unusedFacilities: toDecimal(r.unusedFacilities),
    sharesOnIssue: dec(r.sharesOnIssue),
    sourceDescription: r.sourceDescription,
    sourceUrl: r.sourceUrl,
  };
}

const snapshot = (r: typeof cashFlowReports.$inferSelect) => ({
  securityId: r.securityId,
  form: r.form,
  quarterEnded: r.quarterEnded,
  currency: r.currency,
  cash: r.cash,
  operating: r.operating,
  investing: r.investing,
  financing: r.financing,
  unusedFacilities: r.unusedFacilities,
  sharesOnIssue: r.sharesOnIssue,
  sourceDescription: r.sourceDescription,
  sourceUrl: r.sourceUrl,
});

/** Quarterly cash flow reports (issue #198): entered with their source, deleted to correct; every change audited. */
export function cashFlowReportsRepository(db: Database, userId: string) {
  return {
    async add(input: CashFlowReportInput, actor: "user" | "automation" = "user"): Promise<CashFlowReport> {
      const sourceDescription = input.sourceDescription.trim();
      if (!sourceDescription) throw new CashFlowReportError("Say where the figures come from.");
      if (input.sourceUrl && !input.sourceUrl.startsWith("https://")) throw new CashFlowReportError("The link must start with https://.");
      return db.transaction(async (tx) => {
        const existing = await tx
          .select({ id: cashFlowReports.id })
          .from(cashFlowReports)
          .where(and(eq(cashFlowReports.userId, userId), eq(cashFlowReports.securityId, input.securityId), eq(cashFlowReports.quarterEnded, input.quarterEnded)));
        if (existing.length > 0) throw new CashFlowReportError(`A report for the quarter ended ${input.quarterEnded} is already saved. Delete it first to correct it.`);
        const [row] = await tx
          .insert(cashFlowReports)
          .values({
            userId,
            securityId: input.securityId,
            form: input.form,
            quarterEnded: input.quarterEnded,
            currency: input.currency,
            cash: input.cash.toString(),
            operating: input.operating.toString(),
            investing: input.investing.toString(),
            financing: input.financing?.toString() ?? null,
            unusedFacilities: input.unusedFacilities.toString(),
            sharesOnIssue: input.sharesOnIssue?.toString() ?? null,
            sourceDescription,
            sourceUrl: input.sourceUrl,
          })
          .returning();
        await tx.insert(auditLog).values({ userId, actor, action: "create", entityType: "cash_flow_reports", entityId: row!.id, after: snapshot(row!) });
        return toReport(row!);
      });
    },

    /** Which of these securities have any saved quarterly report (they report quarterly). */
    async securitiesWithReports(securityIds: readonly string[]): Promise<Set<string>> {
      if (securityIds.length === 0) return new Set();
      const rows = await db
        .selectDistinct({ securityId: cashFlowReports.securityId })
        .from(cashFlowReports)
        .where(and(eq(cashFlowReports.userId, userId), inArray(cashFlowReports.securityId, [...securityIds])));
      return new Set(rows.map((r) => r.securityId));
    },

    /** A security's reports, latest quarter first. */
    async list(securityId: string): Promise<CashFlowReport[]> {
      const rows = await db
        .select()
        .from(cashFlowReports)
        .where(and(eq(cashFlowReports.userId, userId), eq(cashFlowReports.securityId, securityId)))
        .orderBy(desc(cashFlowReports.quarterEnded));
      return rows.map(toReport);
    },

    async delete(id: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .delete(cashFlowReports)
          .where(and(eq(cashFlowReports.userId, userId), eq(cashFlowReports.id, id)))
          .returning();
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "delete", entityType: "cash_flow_reports", entityId: id, before: snapshot(row) });
        return true;
      });
    },
  };
}

export type CashFlowReportsRepository = ReturnType<typeof cashFlowReportsRepository>;
