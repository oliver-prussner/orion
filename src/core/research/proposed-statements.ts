import { companyStatementsRepository } from "@/core/db/repositories/company-statements";
import { financialStatementsRepository, type StoredFinancialStatement } from "@/core/db/repositories/financial-statements";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { statementDraftsRepository } from "@/core/db/repositories/statement-drafts";
import type { PortfolioDatabase } from "@/core/portfolio";
import { COMPANY_REPORT_PROVIDER, parseStatementsFile } from "@/core/statements/file";

const periodOf = (s: Pick<StoredFinancialStatement, "type" | "periodLength" | "periodEnd">) => `${s.type}|${s.periodLength}|${s.periodEnd}`;

/**
 * A company's annual accounts as they would be once ollie imports the copies
 * that wait, storing nothing (D-096, D-099). As with an import, the newest
 * report to give a year wins, and a file that no longer passes the checks adds
 * nothing. `waiting` says whether any copy waits.
 */
export async function statementsWithDrafts(db: PortfolioDatabase, userId: string, securityId: string): Promise<{ statements: StoredFinancialStatement[]; waiting: boolean }> {
  const [found, stored, pending] = await Promise.all([
    securityMasterRepository(db).findByIdsWithExchange([securityId]),
    financialStatementsRepository(db).listForSecurity(securityId, { periodLength: "annual" }),
    statementDraftsRepository(db, userId).pending(),
  ]);
  const security = found.get(securityId);
  const drafts = security ? pending.filter((d) => d.exchange === security.exchangeCode && d.code === security.ticker) : [];
  if (!security || drafts.length === 0) return { statements: stored, waiting: false };

  const copies = drafts
    .flatMap((draft) => {
      const file = parseStatementsFile(draft.body);
      const annual = file.ok ? file.statements.filter((s) => s.periodLength === "annual") : [];
      const report = annual.map((s) => String(s.periodEnd)).sort().at(-1);
      return report ? [{ draft, annual, report }] : [];
    })
    .sort((a, b) => a.report.localeCompare(b.report) || a.draft.createdAt.getTime() - b.draft.createdAt.getTime());
  const own = new Map(stored.filter((s) => s.provider === COMPANY_REPORT_PROVIDER).map((s) => [periodOf(s), s]));
  const repo = companyStatementsRepository(db, userId);
  for (const { draft, annual } of copies) {
    for (const s of await repo.wouldStore({ provider: COMPANY_REPORT_PROVIDER, securityId, securityLabel: `${security.exchangeCode}:${security.ticker}`, statements: annual })) {
      own.set(periodOf(s), { ...s, id: draft.id, securityId, provider: COMPANY_REPORT_PROVIDER, licence: "personal", retrievedAt: draft.createdAt, knownAt: draft.createdAt });
    }
  }
  return { statements: [...stored.filter((s) => s.provider !== COMPANY_REPORT_PROVIDER), ...own.values()], waiting: true };
}
