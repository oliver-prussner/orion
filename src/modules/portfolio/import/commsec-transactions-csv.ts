import { dateFromParts, toDecimal, type PlainDate } from "@/core/finance";
import { commsecReference, type TradeTransactionDraft } from "./trade-draft";

/**
 * Parser for CommSec's account Transactions CSV (Portfolio > Accounts >
 * Transactions > Download), used to load a trading history in one go.
 *
 * Layout (checked against a real download from December 2026):
 *   Date,Reference,Details,Debit($),Credit($),Balance($)
 *   15/10/2026,C123456789,B 100 ABC @ 7.810000  ,791.00,,1234.56
 *   19/10/2026,R123456789,Direct Transfer ...,,500.00,1234.56
 * Trades are the rows whose Details read "B|S <units> <code> @ <price>" and
 * whose Reference is "C" and the contract note number, which is the same number
 * as a contract note's CONFIRMATION NO and a statement's CNote, so a trade is
 * refused if it arrives again by another route. Cash rows (transfers, interest)
 * are skipped. Brokerage is not a column: it is the cash debited (buys) or the
 * value less the cash credited (sells). The date is the row's date in the
 * download; the file shows no settlement date.
 */

export class TransactionsCsvError extends Error {
  constructor(message: string) {
    super(`CommSec transactions file: ${message}`);
    this.name = "TransactionsCsvError";
  }
}

export const MAX_TRANSACTIONS_CSV_BYTES = 1024 * 1024;

const HEADER = "Date,Reference,Details,Debit($),Credit($),Balance($)";
const TRADE = /^([BS]) (\d+) ([A-Z0-9]{2,6}) @ (\d+(?:\.\d+)?)$/;
const MONEY = /^\d+(?:\.\d+)?$/;

export interface TransactionsCsv {
  trades: TradeTransactionDraft[];
  /** Rows that are not trades (cash transfers, interest, reversals). */
  otherRows: number;
}

export function parseCommsecTransactionsCsv(text: string): TransactionsCsv {
  if (text.length > MAX_TRANSACTIONS_CSV_BYTES) throw new TransactionsCsvError("file is too large to be a transactions download.");
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "");
  if (lines[0] !== HEADER) throw new TransactionsCsvError("column headings are not the expected ones (Date, Reference, Details, Debit, Credit, Balance).");

  const trades: TradeTransactionDraft[] = [];
  let otherRows = 0;
  lines.slice(1).forEach((line, i) => {
    const row = i + 2;
    const cells = line.split(",");
    if (cells.length !== 6) throw new TransactionsCsvError(`row ${row} does not have six columns.`);
    const [date, reference, details, debit, credit] = cells.map((c) => c.trim()) as [string, string, string, string, string, string];
    const trade = TRADE.exec(details);
    if (!trade) {
      otherRows += 1;
      return;
    }
    const [, side, units, code, price] = trade as unknown as [string, "B" | "S", string, string, string];
    const cnote = /^C(\d+)$/.exec(reference)?.[1];
    if (!cnote) throw new TransactionsCsvError(`row ${row} is a trade without a contract note reference.`);
    const tradeDate = parseDate(date, row);
    const amount = toDecimal(units).times(toDecimal(price));
    const cash = side === "B" ? debit : credit;
    if (!MONEY.test(cash)) throw new TransactionsCsvError(`row ${row} has no ${side === "B" ? "debit" : "credit"} amount.`);
    const fees = side === "B" ? toDecimal(cash).minus(amount) : amount.minus(toDecimal(cash));
    if (fees.isNegative()) throw new TransactionsCsvError(`row ${row}: the cash amount does not cover units times price.`);
    if (toDecimal(units).isZero()) throw new TransactionsCsvError(`row ${row} has no units.`);
    trades.push({
      type: side === "B" ? "buy" : "sell",
      code,
      tradeDate,
      settlementDate: null,
      quantity: units,
      price: toDecimal(price).toString(),
      amount: amount.toFixed(2),
      fees: fees.toFixed(2),
      currency: "AUD",
      externalReference: commsecReference(cnote),
    });
  });

  const references = new Set(trades.map((t) => t.externalReference));
  if (references.size !== trades.length) throw new TransactionsCsvError("two trades share a contract note number.");
  if (trades.length === 0) throw new TransactionsCsvError("no trades found.");
  // Oldest first, as the ledger reads them; the download lists newest first.
  trades.sort((a, b) => a.tradeDate.localeCompare(b.tradeDate) || a.externalReference.localeCompare(b.externalReference));
  return { trades, otherRows };
}

function parseDate(text: string, row: number): PlainDate {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (!m) throw new TransactionsCsvError(`row ${row} has a date that is not day/month/year.`);
  try {
    return dateFromParts(Number(m[3]), Number(m[2]), Number(m[1]));
  } catch {
    throw new TransactionsCsvError(`row ${row} has a date that is not a real date.`);
  }
}
