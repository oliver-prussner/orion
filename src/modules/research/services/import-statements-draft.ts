import { companyStatementsRepository } from "@/core/db/repositories/company-statements";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { statementDraftsRepository } from "@/core/db/repositories/statement-drafts";
import type { PortfolioDatabase } from "@/core/portfolio";
import { importStatementsFile, StatementsImportError } from "@/core/statements";

/** Imports one pending accounts draft and says for which company (null when it was imported before); false (it stays waiting, and the accounts page says why) when it no longer passes the checks. */
export async function importStatementsDraft(db: PortfolioDatabase, userId: string, id: string): Promise<{ securityId: string | null } | false> {
  const drafts = statementDraftsRepository(db, userId);
  const draft = await drafts.get(id);
  if (draft?.status === "imported") return { securityId: null }; // in another tab, or on an earlier press
  if (!draft || draft.status !== "pending") return false;
  try {
    const { securityId } = await importStatementsFile(
      { securities: securityMasterRepository(db), companyStatements: companyStatementsRepository(db, userId) },
      userId,
      draft.body,
      `Orion connector draft ${draft.id}`,
    );
    await drafts.markImported(draft.id);
    return { securityId };
  } catch (error) {
    if (!(error instanceof StatementsImportError)) throw error;
    return false;
  }
}
