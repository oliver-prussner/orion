import { and, asc, eq, inArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { currency, plainDate, toDecimal, type PeriodLength } from "@/core/finance";
import type { FinancialStatement, Licence, ProviderId, StatementType } from "@/core/marketdata/types";
import * as schema from "../schema";
import { financialLineItems, financialReports } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface StoredFinancialStatement extends FinancialStatement {
  readonly id: string;
  readonly securityId: string;
  readonly provider: ProviderId;
  readonly licence: Licence;
  readonly retrievedAt: Date;
}

/**
 * Financial statements as reported (roadmap B6, issue #38). Reference data
 * shared by all users, written only by server jobs. A re-fetch replaces a
 * period's lines with the provider's latest figures (restatements win); the
 * earlier response stays in provider_responses.
 */
export function financialStatementsRepository(db: Database) {
  return {
    /** Stores each statement for `securityId`; returns how many statements were written. */
    async upsert(
      securityId: string,
      statements: readonly FinancialStatement[],
      source: { provider: ProviderId; licence: Licence; retrievedAt: Date },
    ): Promise<number> {
      if (statements.length === 0) return 0;
      return db.transaction(async (tx) => {
        for (const s of statements) {
          const values = {
            fiscalPeriod: s.fiscalPeriod,
            periodStart: s.periodStart,
            periodEnd: s.periodEnd,
            periodLength: s.periodLength,
            accountingStandard: s.accountingStandard,
            currency: s.currency,
            unit: s.unit.toString(),
            licence: source.licence,
            retrievedAt: source.retrievedAt,
          };
          const [report] = await tx
            .insert(financialReports)
            .values({ securityId, statementType: s.type, provider: source.provider, ...values })
            .onConflictDoUpdate({
              target: [financialReports.securityId, financialReports.statementType, financialReports.periodLength, financialReports.periodEnd, financialReports.provider],
              set: values,
            })
            .returning({ id: financialReports.id });
          await tx.delete(financialLineItems).where(eq(financialLineItems.reportId, report!.id));
          if (s.lineItems.length > 0) {
            await tx.insert(financialLineItems).values(
              s.lineItems.map((li, position) => ({ reportId: report!.id, code: li.code, label: li.label, value: li.value.toString(), position })),
            );
          }
        }
        return statements.length;
      });
    },

    /** Every stored statement for a security, oldest period first. */
    async listForSecurity(securityId: string, options: { periodLength?: PeriodLength; provider?: ProviderId } = {}): Promise<StoredFinancialStatement[]> {
      const conditions = [eq(financialReports.securityId, securityId)];
      if (options.periodLength) conditions.push(eq(financialReports.periodLength, options.periodLength));
      if (options.provider) conditions.push(eq(financialReports.provider, options.provider));
      const reports = await db
        .select()
        .from(financialReports)
        .where(and(...conditions))
        .orderBy(asc(financialReports.periodEnd), asc(financialReports.statementType));
      if (reports.length === 0) return [];
      const lines = await db
        .select()
        .from(financialLineItems)
        .where(inArray(financialLineItems.reportId, reports.map((r) => r.id)))
        .orderBy(asc(financialLineItems.position));
      const byReport = new Map<string, (typeof lines)[number][]>();
      for (const line of lines) byReport.set(line.reportId, [...(byReport.get(line.reportId) ?? []), line]);
      return reports.map((r) => ({
        id: r.id,
        securityId: r.securityId,
        type: r.statementType as StatementType,
        fiscalPeriod: r.fiscalPeriod,
        periodStart: plainDate(r.periodStart),
        periodEnd: plainDate(r.periodEnd),
        periodLength: r.periodLength,
        accountingStandard: r.accountingStandard,
        currency: currency(r.currency),
        unit: toDecimal(r.unit),
        provider: r.provider,
        licence: r.licence,
        retrievedAt: r.retrievedAt,
        lineItems: (byReport.get(r.id) ?? []).map((l) => ({ code: l.code, label: l.label, value: toDecimal(l.value) })),
      }));
    },
  };
}

export type FinancialStatementsRepository = ReturnType<typeof financialStatementsRepository>;
