import { createHash } from "node:crypto";
import type { ImportResult, PortfolioRepository } from "@/core/db/repositories/portfolio";
import type { SecurityMasterRepository, SecurityRow } from "@/core/db/repositories/securities";
import { parseCommsecStatementPdf, statementTradeDrafts } from "../import/commsec-statement";
import { parseCommsecTransactionsCsv } from "../import/commsec-transactions-csv";
import {
  parseCommsecTradeConfirmationPdf,
  toTradeTransactionDraft,
} from "../import/commsec-trade-confirmation";
import type { TradeTransactionDraft } from "../import/trade-draft";

/**
 * Importing CommSec PDFs into an account, in two steps:
 * 1. preview: parse the file, match each code to the security master, and mark
 *    trades the account already has (same CommSec confirmation number);
 * 2. commit: parse the same file again and store the new trades with their
 *    import batch, creating any missing ASX securities.
 * Nothing is written by the preview. The commit is one database transaction.
 */

export type CommsecDocumentKind = "statement" | "contract_note" | "transactions_csv";

export interface CommsecFile {
  kind: CommsecDocumentKind;
  fileName: string;
  bytes: Uint8Array;
}

export interface PreviewRow {
  draft: TradeTransactionDraft;
  /** Name as printed by CommSec, used if the security has to be created. */
  printedName: string;
  security: { status: "matched"; id: string; name: string } | { status: "new"; name: string; type: SecurityRow["type"] };
  status: "new" | "already_imported";
}

export interface ImportPreview {
  kind: CommsecDocumentKind;
  fileSha256: string;
  /** Set when this exact file was imported before. */
  previousImportAt: Date | null;
  rows: PreviewRow[];
  /** What the document cannot show; shown to the user next to the preview. */
  notes: string[];
}

export interface ImportDeps {
  portfolio: PortfolioRepository;
  securities: SecurityMasterRepository;
}

const EXCHANGE = "ASX";

const IMPORT_SOURCES = {
  statement: "commsec_statement_pdf",
  contract_note: "commsec_contract_note",
  transactions_csv: "commsec_transactions_csv",
} as const;

export class ImportRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportRefusedError";
  }
}

export async function previewCommsecImport(deps: ImportDeps, accountId: string, file: CommsecFile): Promise<ImportPreview> {
  const account = await deps.portfolio.getAccount(accountId);
  if (!account) throw new ImportRefusedError("Account not found.");
  if (account.baseCurrency !== "AUD") throw new ImportRefusedError("CommSec imports need an AUD account.");

  const parsed = await readFile(file);
  const fileSha256 = sha256(file.bytes);
  const previous = await deps.portfolio.findImportBatch(fileSha256);
  const known = await deps.securities.findActive(EXCHANGE, [...new Set(parsed.rows.map((r) => r.draft.code))]);
  const existing = await deps.portfolio.existingReferences(accountId, parsed.rows.map((r) => r.draft.externalReference));

  return {
    kind: file.kind,
    fileSha256,
    previousImportAt: previous?.committedAt ?? previous?.createdAt ?? null,
    notes: parsed.notes,
    rows: parsed.rows.map(({ draft, printedName }) => {
      const match = known.get(draft.code);
      return {
        draft,
        printedName,
        security: match
          ? { status: "matched" as const, id: match.id, name: match.name }
          : { status: "new" as const, ...newSecurityFromPrintedName(printedName) },
        status: existing.has(draft.externalReference) ? ("already_imported" as const) : ("new" as const),
      };
    }),
  };
}

export async function commitCommsecImport(deps: ImportDeps, userId: string, accountId: string, file: CommsecFile): Promise<ImportResult> {
  const preview = await previewCommsecImport(deps, accountId, file);
  if (preview.previousImportAt) throw new ImportRefusedError("This file has already been imported.");

  const securityIds = new Map<string, string>();
  for (const row of preview.rows) {
    if (row.status === "already_imported" || securityIds.has(row.draft.code)) continue;
    if (row.security.status === "matched") {
      securityIds.set(row.draft.code, row.security.id);
    } else {
      const created = await deps.securities.ensure(
        { exchangeCode: EXCHANGE, ticker: row.draft.code, name: row.security.name, type: row.security.type, currency: "AUD" },
        userId,
        `CommSec ${file.kind} import`,
      );
      securityIds.set(row.draft.code, created.id);
    }
  }

  const result = await deps.portfolio.importTransactions(
    {
      accountId,
      source: IMPORT_SOURCES[file.kind],
      fileName: file.fileName,
      fileSha256: preview.fileSha256,
    },
    preview.rows
      .filter((row) => row.status === "new")
      .map(({ draft }) => ({
        type: draft.type,
        tradeDate: draft.tradeDate,
        settlementDate: draft.settlementDate,
        securityId: securityIds.get(draft.code)!,
        quantity: draft.quantity,
        price: draft.price,
        amount: draft.amount,
        fees: draft.fees,
        currency: draft.currency,
        externalReference: draft.externalReference,
      })),
  );
  const alreadyImported = preview.rows.filter((r) => r.status === "already_imported").map((r) => r.draft.externalReference);
  return { ...result, skippedReferences: [...alreadyImported, ...result.skippedReferences] };
}

/**
 * A provisional security-master entry from CommSec's printed name, e.g.
 * "EXAMPLE LTD ORDINARY FULLY PAID" becomes "EXAMPLE LTD". The type is "etf" only
 * when the name says ETF. Both can be corrected when provider data arrives.
 */
export function newSecurityFromPrintedName(printed: string): { name: string; type: SecurityRow["type"] } {
  let name = printed.replace(/\s+/g, " ").trim();
  // Statements sometimes print the name twice ("X ETF X ETF").
  const words = name.split(" ");
  if (words.length % 2 === 0) {
    const half = words.length / 2;
    if (words.slice(0, half).join(" ") === words.slice(half).join(" ")) name = words.slice(0, half).join(" ");
  }
  name = name.replace(/ ORDINARY FULLY PAID$/, "");
  return { name, type: /\bETF\b/.test(name) ? "etf" : "stock" };
}

async function readFile(file: CommsecFile): Promise<{ rows: Array<{ draft: TradeTransactionDraft; printedName: string }>; notes: string[] }> {
  if (file.kind === "contract_note") {
    const note = await parseCommsecTradeConfirmationPdf(file.bytes);
    return { rows: [{ draft: toTradeTransactionDraft(note), printedName: note.companyName }], notes: [] };
  }
  if (file.kind === "transactions_csv") {
    const csv = parseCommsecTransactionsCsv(new TextDecoder("utf-8", { fatal: true }).decode(file.bytes));
    return {
      // The file prints codes only; a code missing from the security master is created under its code.
      rows: csv.trades.map((draft) => ({ draft, printedName: draft.code })),
      notes: [
        "Dates are as the transactions file shows them; it shows no settlement dates.",
        `${csv.otherRows} cash ${csv.otherRows === 1 ? "row" : "rows"} (transfers, interest) skipped: Orion records trades from this file, not cash movements.`,
        "Takeovers, dividends, transfers and other corporate actions are not in this file; enter them separately.",
      ],
    };
  }
  const statement = await parseCommsecStatementPdf(file.bytes);
  return {
    rows: statementTradeDrafts(statement).map((draft, i) => ({ draft, printedName: statement.trades[i]!.securityName })),
    notes: [
      "Statements do not show settlement dates.",
      "Takeovers, transfers and other corporate actions are not on the statement; enter them separately.",
    ],
  };
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
