import { LISTING_EXCHANGES } from "@/core/marketdata/exchanges";
import type { CompanyStatementsRepository } from "@/core/db/repositories/company-statements";
import type { SecurityMasterRepository } from "@/core/db/repositories/securities";
import type { FinancialStatement } from "@/core/marketdata/types";
import { COMPANY_REPORT_PROVIDER, MAX_STATEMENTS_FILE_BYTES, parseStatementsFile, type StatementsFile } from "./file";

/**
 * Statements import (issue #188): a statements file copied from a company's
 * annual report in a Claude session is checked, then stored as company-reported
 * statements. Ratios, valuation pre-fill, comparisons and outcomes read them
 * like SEC statements.
 */

export class StatementsImportError extends Error {
  constructor(
    message: string,
    readonly problems: readonly string[] = [],
  ) {
    super(message);
    this.name = "StatementsImportError";
  }
}

export interface StatementsImportDeps {
  securities: SecurityMasterRepository;
  companyStatements: CompanyStatementsRepository;
}

export interface CheckedStatementsFile {
  file: StatementsFile;
  statements: FinancialStatement[];
  warnings: string[];
}

export interface StatementsImportResult extends CheckedStatementsFile {
  securityId: string;
  statementsWritten: number;
  /** Years left as a newer report gave them, because this file comes from an older report. */
  keptNewer: string[];
}

/** Checks a file without storing anything. */
export function checkStatementsFile(raw: string): CheckedStatementsFile {
  if (new TextEncoder().encode(raw).byteLength > MAX_STATEMENTS_FILE_BYTES) {
    throw new StatementsImportError(`The file is larger than ${MAX_STATEMENTS_FILE_BYTES / 1024} KB.`);
  }
  const result = parseStatementsFile(raw);
  if (!result.ok) throw new StatementsImportError("The statements file has problems. Ask Claude to fix them and save the file again.", result.errors);
  return { file: result.file, statements: result.statements, warnings: result.warnings };
}

export async function importStatementsFile(deps: StatementsImportDeps, userId: string, raw: string, fileName: string, now = new Date()): Promise<StatementsImportResult> {
  const checked = checkStatementsFile(raw);
  const { exchange, code, name } = checked.file.company;
  const security = await deps.securities.ensure(
    // Statements files do not say stock or ETF; new listings start as stock and can be corrected later.
    { exchangeCode: exchange, ticker: code, name, type: "stock", currency: LISTING_EXCHANGES[exchange] },
    userId,
    `statements import ${fileName}`,
  );
  const { statementsWritten, keptNewer } = await deps.companyStatements.import({
    provider: COMPANY_REPORT_PROVIDER,
    securityId: security.id,
    securityLabel: `${exchange}:${code}`,
    statements: checked.statements,
    rawBody: raw,
    fileName,
    sourceUrl: checked.file.source.url,
    sourceTitle: checked.file.source.title,
    retrievedAt: now,
  });
  const warnings =
    keptNewer.length > 0
      ? [...checked.warnings, `${keptNewer.join(", ")} kept the figures from the newer report already imported, which may have restated them. The other years in this file were added.`]
      : checked.warnings;
  return { ...checked, warnings, securityId: security.id, statementsWritten, keptNewer };
}
