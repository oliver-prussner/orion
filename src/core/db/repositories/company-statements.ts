import { and, asc, eq, isNull, max, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { FinancialStatement, ProviderId } from "@/core/marketdata/types";
import * as schema from "../schema";
import { COMPANY_REPORT_PROVIDER, parseStatementsFile } from "@/core/statements/file";
import { auditLog, financialReports } from "../schema";
import { writeStatements } from "./financial-statements";
import { providerResponsesRepository, responseBodies, type ResponseBody } from "./provider-responses";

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
 * A later year's report often restates the year before. So a year Orion holds
 * keeps its stored figures when a newer report than this file's gave them; a
 * fuller copy of the same report replaces them, whatever later years Orion
 * also holds. Which reports gave a year is read from the files kept as
 * received. The kept years are returned so the page can say so.
 */
export function companyStatementsRepository(db: Database, userId: string) {
  return {
    /** What importing these statements would store, leaving out years a newer report already gave. Stores nothing. */
    async wouldStore(input: Pick<CompanyStatementsImport, "provider" | "securityId" | "securityLabel" | "statements">): Promise<FinancialStatement[]> {
      return (await withoutOlderRestatements(db, input)).toWrite;
    },

    async import(input: CompanyStatementsImport): Promise<{ statementsWritten: number; bodySha256: string; keptNewer: string[] }> {
      return db.transaction(async (tx) => {
        const { toWrite, keptNewer } = await withoutOlderRestatements(tx, input);
        const raw = await providerResponsesRepository(tx).save({
          provider: input.provider,
          requestKey: requestKey(input.securityLabel),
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

/** The annual year ends a kept statements file covers; empty when it cannot be read. */
function yearEnds(body: string): string[] {
  const parsed = parseStatementsFile(body);
  return parsed.ok ? parsed.statements.filter((s) => s.periodLength === "annual").map((s) => String(s.periodEnd)) : [];
}

/** For each year end, the latest year of any report among `files` that covers it: the newest report to give that year. */
function newestReportByYear(files: readonly ResponseBody[]): Map<string, string> {
  const newest = new Map<string, string>();
  for (const file of files) {
    const ends = yearEnds(file.body);
    const report = [...ends].sort().at(-1);
    if (!report) continue;
    for (const end of ends) if (report > (newest.get(end) ?? "")) newest.set(end, report);
  }
  return newest;
}

/**
 * Drops the statements for periods Orion already holds from a newer report,
 * which may have restated them. When no kept file covers a stored year, a
 * later stored year counts as the sign of a newer report.
 */
async function withoutOlderRestatements(tx: Database, input: Pick<CompanyStatementsImport, "provider" | "securityId" | "securityLabel" | "statements">): Promise<{ toWrite: FinancialStatement[]; keptNewer: string[] }> {
  const annual = input.statements.filter((s) => s.periodLength === "annual");
  if (annual.length === 0) return { toWrite: [...input.statements], keptNewer: [] };
  const fileLatest = annual.map((s) => String(s.periodEnd)).sort().at(-1)!;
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
  const newest = newestReportByYear(await responseBodies(tx, input.provider, requestKey(input.securityLabel)));
  const toWrite: FinancialStatement[] = [];
  const kept = new Set<string>();
  for (const s of input.statements) {
    const fromNewer = (newest.get(String(s.periodEnd)) ?? storedLatest) > fileLatest;
    if (fromNewer && held.has(`${s.type}|${s.periodLength}|${s.periodEnd}`)) kept.add(s.fiscalPeriod);
    else toWrite.push(s);
  }
  return { toWrite, keptNewer: [...kept] };
}

function requestKey(securityLabel: string): string {
  return `statements/${securityLabel}`;
}

/**
 * Until 29 December 2026 an import skipped every year Orion already held as
 * soon as any later year was stored, so a fuller copy of the same report added
 * nothing. This stores those accepted years now: for each import that skipped
 * years, the ones where its file is still the latest copy of the newest report
 * to give them. Each repair is audited against its file, so it happens once.
 */
export async function storeSkippedYears(db: Database, now: Date): Promise<{ files: number; statementsWritten: number }> {
  const skipped = await db
    .select({ userId: auditLog.userId, securityId: auditLog.entityId, after: auditLog.after })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityType, "financial_reports"),
        eq(auditLog.action, "create"),
        sql`${auditLog.after} ? 'keptNewerReportFor'`,
        sql`not exists (select 1 from audit_log done where done.entity_type = 'financial_reports' and done.action = 'update' and done.entity_id = ${auditLog.entityId} and done.after ->> 'storedSkippedYearsOf' = ${auditLog.after} ->> 'bodySha256')`,
      ),
    )
    .orderBy(asc(auditLog.createdAt));
  let files = 0;
  let statementsWritten = 0;
  for (const row of skipped) {
    const after = row.after as { security: string; bodySha256: string; keptNewerReportFor: string[] };
    if (!row.securityId) continue;
    const securityId = row.securityId;
    await db.transaction(async (tx) => {
      const all = await responseBodies(tx, COMPANY_REPORT_PROVIDER, requestKey(after.security));
      const own = all.find((f) => f.bodySha256 === after.bodySha256);
      const parsed = own && parseStatementsFile(own.body);
      if (!own || !parsed?.ok) return;
      const ownReport = yearEnds(own.body).sort().at(-1)!;
      const newest = newestReportByYear(all);
      const laterCopies = all.filter((f) => f.retrievedAt > own.retrievedAt && yearEnds(f.body).sort().at(-1) === ownReport);
      const toWrite = parsed.statements.filter(
        (s) =>
          after.keptNewerReportFor.includes(s.fiscalPeriod) &&
          newest.get(String(s.periodEnd)) === ownReport &&
          !laterCopies.some((f) => yearEnds(f.body).includes(String(s.periodEnd))),
      );
      const written = await writeStatements(tx, securityId, toWrite, { provider: COMPANY_REPORT_PROVIDER, licence: "personal", retrievedAt: now });
      await tx.insert(auditLog).values({
        userId: row.userId,
        actor: "system",
        action: "update",
        entityType: "financial_reports",
        entityId: securityId,
        after: { security: after.security, periods: [...new Set(toWrite.map((s) => s.fiscalPeriod))], statements: written, storedSkippedYearsOf: after.bodySha256 },
      });
      if (written > 0) files++;
      statementsWritten += written;
    });
  }
  return { files, statementsWritten };
}
