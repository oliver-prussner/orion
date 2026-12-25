import { and, eq, isNull, max } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { FinancialStatement, ProviderId } from "@/core/marketdata/types";
import * as schema from "../schema";
import { auditLog, financialReports } from "../schema";
import { writeStatements } from "./financial-statements";
import { providerResponsesRepository } from "./provider-responses";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface CompanyStatementsImport {
  readonly provider: ProviderId;
  readonly securityId: string;
  readonly securityLabel: string;
  readonly statements: readonly FinancialStatement[];
  /** The statements file exactly as received. */
  readonly rawBody: string;
  readonly fileName: string;
  readonly sourceUrl: string;
  readonly sourceTitle: string;
  readonly retrievedAt: Date;
}

/**
 * Statements copied from a company's own report and imported by a user
 * (issue #188). In one transaction: the file is kept as received in the raw
 * response store, the statements are stored next to provider statements
 * (a re-import of a period replaces it), and the import is audited.
 *
 * A later year's report often restates the year before. So when this file
 * comes from an older report than one already imported (Orion already holds a
 * later financial year from this provider), the years it shares with what is
 * stored keep the stored, newer figures; only years Orion lacks are added.
 * The kept years are returned so the page can say so.
 */
export function companyStatementsRepository(db: Database, userId: string) {
  return {
    async import(input: CompanyStatementsImport): Promise<{ statementsWritten: number; bodySha256: string; keptNewer: string[] }> {
      return db.transaction(async (tx) => {
        const { toWrite, keptNewer } = await withoutOlderRestatements(tx, input);
        const raw = await providerResponsesRepository(tx).save({
          provider: input.provider,
          requestKey: `statements/${input.securityLabel}`,
          request: input.sourceUrl,
          contentType: "application/json",
          body: input.rawBody,
          licence: "personal",
          retrievedAt: input.retrievedAt,
        });
        const statementsWritten = await writeStatements(tx, input.securityId, toWrite, {
          provider: input.provider,
          licence: "personal",
          retrievedAt: input.retrievedAt,
        });
        await tx.insert(auditLog).values({
          userId,
          actor: "user",
          action: "create",
          entityType: "financial_reports",
          entityId: input.securityId,
          after: {
            security: input.securityLabel,
            periods: [...new Set(input.statements.map((s) => s.fiscalPeriod))],
            statements: statementsWritten,
            ...(keptNewer.length > 0 ? { keptNewerReportFor: keptNewer } : {}),
            source: { title: input.sourceTitle, url: input.sourceUrl },
            file: input.fileName,
            bodySha256: raw.bodySha256,
          },
        });
        return { statementsWritten, bodySha256: raw.bodySha256, keptNewer };
      });
    },
  };
}

export type CompanyStatementsRepository = ReturnType<typeof companyStatementsRepository>;

/**
 * Drops the statements of an older report for periods Orion already holds,
 * when a later annual period from the same provider is stored (that later
 * report is the newer one, and may have restated these years).
 */
async function withoutOlderRestatements(tx: Database, input: CompanyStatementsImport): Promise<{ toWrite: FinancialStatement[]; keptNewer: string[] }> {
  const annual = input.statements.filter((s) => s.periodLength === "annual");
  if (annual.length === 0) return { toWrite: [...input.statements], keptNewer: [] };
  const fileLatest = annual.map((s) => s.periodEnd).sort().at(-1)!;
  const current = and(eq(financialReports.securityId, input.securityId), eq(financialReports.provider, input.provider), isNull(financialReports.supersededAt));
  const [latest] = await tx
    .select({ periodEnd: max(financialReports.periodEnd) })
    .from(financialReports)
    .where(and(current, eq(financialReports.periodLength, "annual")));
  const storedLatest = latest?.periodEnd ? String(latest.periodEnd).slice(0, 10) : null;
  if (!storedLatest || storedLatest <= fileLatest) return { toWrite: [...input.statements], keptNewer: [] };
  const stored = await tx
    .select({ type: financialReports.statementType, length: financialReports.periodLength, end: financialReports.periodEnd })
    .from(financialReports)
    .where(current);
  const held = new Set(stored.map((r) => `${r.type}|${r.length}|${String(r.end).slice(0, 10)}`));
  const toWrite: FinancialStatement[] = [];
  const kept = new Set<string>();
  for (const s of input.statements) {
    if (held.has(`${s.type}|${s.periodLength}|${s.periodEnd}`)) kept.add(s.fiscalPeriod);
    else toWrite.push(s);
  }
  return { toWrite, keptNewer: [...kept] };
}
