import { companyStatementsRepository } from "@/core/db/repositories/company-statements";
import { financialStatementsRepository, type StoredFinancialStatement } from "@/core/db/repositories/financial-statements";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { statementDraftsRepository, type StatementDraftRow } from "@/core/db/repositories/statement-drafts";
import type { PortfolioDatabase } from "@/core/portfolio";
import { COMPANY_REPORT_PROVIDER, parseStatementsFile } from "@/core/statements/file";

const periodOf = (s: Pick<StoredFinancialStatement, "type" | "periodLength" | "periodEnd">) => `${s.type}|${s.periodLength}|${s.periodEnd}`;

/**
 * A company's annual accounts as they would be once ollie imports the copies
 * that wait, storing nothing (D-096, D-099). As with an import, the newest
 * report to give a year wins, and a file that no longer passes the checks adds
 * nothing. `waiting` says whether any copy waits.
 */
export async function statementsWithDrafts(db: PortfolioDatabase, userId: string, securityId: string): Promise<StatementsWithDrafts> {
  return (await statementsWithDraftsOf(db, userId, [securityId])).get(securityId)!;
}

export interface StatementsWithDrafts {
  readonly statements: StoredFinancialStatement[];
  readonly waiting: boolean;
}

/** The same for several companies, reading the records once for all of them. */
export async function statementsWithDraftsOf(db: PortfolioDatabase, userId: string, securityIds: readonly string[]): Promise<Map<string, StatementsWithDrafts>> {
  if (securityIds.length === 0) return new Map();
  const [found, storedOf, pending] = await Promise.all([
    securityMasterRepository(db).findByIdsWithExchange(securityIds),
    financialStatementsRepository(db).listForSecurities(securityIds, { periodLength: "annual" }),
    statementDraftsRepository(db, userId).pending(),
  ]);
  const read = await Promise.all(
    securityIds.map(async (id): Promise<[string, StatementsWithDrafts]> => {
      const security = found.get(id);
      const stored = storedOf.get(id) ?? [];
      const drafts = security ? pending.filter((d) => d.exchange === security.exchangeCode && d.code === security.ticker) : [];
      return [id, security && drafts.length > 0 ? { statements: await withCopies(db, userId, { id, label: `${security.exchangeCode}:${security.ticker}` }, stored, drafts), waiting: true } : { statements: stored, waiting: false }];
    }),
  );
  return new Map(read);
}

async function withCopies(db: PortfolioDatabase, userId: string, security: { id: string; label: string }, stored: readonly StoredFinancialStatement[], drafts: readonly StatementDraftRow[]): Promise<StoredFinancialStatement[]> {
  const copies = drafts
    .flatMap((draft) => {
      const file = parseStatementsFile(draft.body);
      const annual = file.ok ? file.statements.filter((s) => s.periodLength === "annual") : [];
      const report = annual.map((s) => String(s.periodEnd)).sort().at(-1);
      return report ? [{ draft, annual, report }] : [];
    })
    .sort((a, b) => a.report.localeCompare(b.report) || a.draft.createdAt.getTime() - b.draft.createdAt.getTime());
  const own = new Map(stored.filter((s) => s.provider === COMPANY_REPORT_PROVIDER).map((s) => [periodOf(s), s]));
  const copied = own.size > 0;
  const repo = companyStatementsRepository(db, userId);
  for (const { draft, annual } of copies) {
    // With no copied accounts stored yet, there is no newer report to give way to.
    const adds = copied ? await repo.wouldStore({ provider: COMPANY_REPORT_PROVIDER, securityId: security.id, securityLabel: security.label, statements: annual }) : annual;
    for (const s of adds) {
      own.set(periodOf(s), { ...s, id: draft.id, securityId: security.id, provider: COMPANY_REPORT_PROVIDER, licence: "personal", retrievedAt: draft.createdAt, knownAt: draft.createdAt });
    }
  }
  return [...stored.filter((s) => s.provider !== COMPANY_REPORT_PROVIDER), ...own.values()];
}
