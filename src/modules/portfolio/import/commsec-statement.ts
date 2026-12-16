import { currency, dateFromParts, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { extractPdfCells, groupIntoLines, type PdfTextLine } from "@/core/sources/pdf-text";
import { commsecReference, type TradeTransactionDraft } from "./trade-draft";

/**
 * Parser for the "Transaction Summary" section of CommSec's Financial Year
 * statement PDF (Portfolio > Statements > Financial Year Summary). It lists every
 * buy and sell placed through CommSec in the year, grouped by security, with
 * each trade's contract note number (CNote).
 *
 * Layout checked against ollie's FY2025 and FY2026 statements. Each security
 * block is: "CODE - NAME" line, column header line ("Date Type Quantity Unit
 * Price Trade Value Brokerage+GST GST CNote Total Value"), one line per trade,
 * then "Sub Total" with brokerage, GST and total value. The section header gives
 * Total Buys and Total Sells for the year.
 *
 * Every subtotal and the year totals are checked against the rows, so a missed
 * or misread row fails loudly. What CommSec leaves out of this section (corporate
 * actions such as takeovers, transfers, IPOs) has to be entered separately.
 *
 * Sells: none in the samples. A sell's total value is assumed to be trade value
 * less brokerage; a statement that disagrees fails the checks.
 */

export class StatementError extends Error {
  constructor(message: string) {
    super(`CommSec statement: ${message}`);
    this.name = "StatementError";
  }
}

export interface StatementTrade {
  code: string;
  securityName: string;
  side: "buy" | "sell";
  tradeDate: PlainDate;
  quantity: Decimal;
  price: Decimal;
  tradeValue: Decimal;
  brokerage: Decimal;
  gst: Decimal;
  confirmationNumber: string;
  totalValue: Decimal;
}

export interface CommsecStatementTrades {
  periodStart: PlainDate;
  periodEnd: PlainDate;
  trades: StatementTrade[];
  totalBuys: Decimal;
  totalSells: Decimal;
}

const MONTHS: Record<string, number> = {
  Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12,
};
const FULL_MONTHS: Record<string, number> = {
  JANUARY: 1, FEBRUARY: 2, MARCH: 3, APRIL: 4, MAY: 5, JUNE: 6, JULY: 7, AUGUST: 8, SEPTEMBER: 9, OCTOBER: 10, NOVEMBER: 11, DECEMBER: 12,
};

const AMOUNT = String.raw`\$((?:\d{1,3}(?:,\d{3})*|\d*)\.\d{2})`;
const PERIOD = /^(\d{1,2}) ([A-Z]+) (\d{4}) - (\d{1,2}) ([A-Z]+) (\d{4})$/;
const SECURITY = /^([A-Z0-9]{2,6}) - (.+)$/;
const COLUMN_HEADER = "Date Type Quantity Unit Price Trade Value Brokerage+GST GST CNote Total Value";
const ROW = new RegExp(
  String.raw`^(\d{2})-([A-Z][a-z]{2})-(\d{4}) (Buy|Sell) (\d{1,3}(?:,\d{3})*|\d+) \$(\d*\.\d+) ${AMOUNT} ${AMOUNT} ${AMOUNT} (\d+) ${AMOUNT}$`,
);
const SUB_TOTAL = new RegExp(String.raw`^Sub Total ${AMOUNT} ${AMOUNT} ${AMOUNT}$`);
const TOTAL_BUYS = new RegExp(String.raw`Total Buys \(inc\. Brokerage \+ GST\) ${AMOUNT}$`);
const TOTAL_SELLS = new RegExp(String.raw`Total Sells \(inc\. Brokerage \+ GST\) ${AMOUNT}$`);
/** Unit price is printed to 4 decimals, so units x price can differ from trade value by rounding. */
const PRICE_TOLERANCE = toDecimal("0.005");

const money = (text: string) => toDecimal(text.replaceAll(",", "") || "0");

export function parseCommsecStatementTrades(lines: readonly PdfTextLine[]): CommsecStatementTrades {
  const texts = lines.map((line) => ({ page: line.page, text: line.cells.map((c) => c.text).join(" ").replace(/\s+/g, " ").trim() }));
  const summaryPages = new Set(texts.filter((t) => t.text === COLUMN_HEADER).map((t) => t.page));
  if (summaryPages.size === 0) throw new StatementError('no "Transaction Summary" table found.');

  // The section's own header: period and year totals.
  const sectionLines = texts.filter((t) => summaryPages.has(t.page));
  const period = sectionLines.map((t) => PERIOD.exec(t.text)).find((m) => m !== null);
  if (!period) throw new StatementError("statement period not found.");
  const periodStart = fullDate(period[1]!, period[2]!, period[3]!);
  const periodEnd = fullDate(period[4]!, period[5]!, period[6]!);
  const totalBuys = single(sectionLines, TOTAL_BUYS, "Total Buys");
  const totalSells = single(sectionLines, TOTAL_SELLS, "Total Sells");

  const trades: StatementTrade[] = [];
  let block: { code: string; name: string; rows: StatementTrade[] } | null = null;

  for (let i = 0; i < texts.length; i++) {
    const { text } = texts[i]!;
    if (block === null) {
      if (text !== COLUMN_HEADER) continue;
      const security = SECURITY.exec(texts[i - 1]?.text ?? "");
      if (!security) throw new StatementError(`table header without a "CODE - NAME" line before it (line ${i}).`);
      block = { code: security[1]!, name: security[2]!, rows: [] };
      continue;
    }

    const row = ROW.exec(text);
    if (row) {
      block.rows.push(readRow(row, block.code, block.name, periodStart, periodEnd));
      continue;
    }
    const sub = SUB_TOTAL.exec(text);
    if (sub) {
      checkSubTotal(block.code, block.rows, money(sub[1]!), money(sub[2]!), money(sub[3]!));
      trades.push(...block.rows);
      block = null;
      continue;
    }
    if (text.startsWith("Generated ")) {
      throw new StatementError(`the ${block.code} table has no Sub Total before the page ends (tables split across pages have not been seen yet).`);
    }
    throw new StatementError(`unexpected line in the ${block.code} table: "${text}".`);
  }
  if (block !== null) throw new StatementError(`the ${block.code} table has no Sub Total line.`);
  if (trades.length === 0) throw new StatementError("Transaction Summary has no trades.");

  const sumOf = (side: "buy" | "sell") =>
    trades.filter((t) => t.side === side).reduce((s, t) => s.plus(t.totalValue), toDecimal(0));
  if (!sumOf("buy").equals(totalBuys)) {
    throw new StatementError(`buys add up to ${sumOf("buy").toFixed(2)} but Total Buys is ${totalBuys.toFixed(2)}.`);
  }
  if (!sumOf("sell").equals(totalSells)) {
    throw new StatementError(`sells add up to ${sumOf("sell").toFixed(2)} but Total Sells is ${totalSells.toFixed(2)}.`);
  }
  const references = new Set(trades.map((t) => t.confirmationNumber));
  if (references.size !== trades.length) throw new StatementError("two trades share a CNote number.");

  trades.sort((a, b) => (a.tradeDate < b.tradeDate ? -1 : a.tradeDate > b.tradeDate ? 1 : 0));
  return { periodStart, periodEnd, trades, totalBuys, totalSells };
}

/** Ledger fields for each trade. Settlement dates are not on the statement. */
export function statementTradeDrafts(statement: CommsecStatementTrades): TradeTransactionDraft[] {
  return statement.trades.map((t) => ({
    type: t.side,
    code: t.code,
    tradeDate: t.tradeDate,
    settlementDate: null,
    quantity: t.quantity.toString(),
    price: t.price.toString(),
    amount: t.tradeValue.toFixed(2),
    fees: t.brokerage.toFixed(2),
    currency: currency("AUD"),
    externalReference: commsecReference(t.confirmationNumber),
  }));
}

/** Reads a statement PDF (size-limited) and parses its Transaction Summary. */
export async function parseCommsecStatementPdf(bytes: Uint8Array): Promise<CommsecStatementTrades> {
  const cells = await extractPdfCells(bytes, { maxBytes: MAX_STATEMENT_BYTES, maxPages: 40 });
  return parseCommsecStatementTrades(groupIntoLines(cells));
}

/** Real statements are about 100 KB. */
export const MAX_STATEMENT_BYTES = 5 * 1024 * 1024;

function readRow(row: RegExpExecArray, code: string, name: string, start: PlainDate, end: PlainDate): StatementTrade {
  const [, day, mon, year, side, qty, price, tradeValue, brokerage, gst, cnote, total] = row;
  const month = MONTHS[mon!];
  if (month === undefined) throw new StatementError(`unknown month "${mon}".`);
  const tradeDate = safeDate(Number(year), month, Number(day), row[0]);
  if (tradeDate < start || tradeDate > end) {
    throw new StatementError(`trade on ${tradeDate} is outside the statement period ${start} to ${end}.`);
  }
  const trade: StatementTrade = {
    code,
    securityName: name,
    side: side === "Buy" ? "buy" : "sell",
    tradeDate,
    quantity: toDecimal(qty!.replaceAll(",", "")),
    price: toDecimal(price!),
    tradeValue: money(tradeValue!),
    brokerage: money(brokerage!),
    gst: money(gst!),
    confirmationNumber: cnote!,
    totalValue: money(total!),
  };
  if (trade.quantity.lessThanOrEqualTo(0)) throw new StatementError(`zero units in "${row[0]}".`);
  const expectedTotal = trade.side === "buy" ? trade.tradeValue.plus(trade.brokerage) : trade.tradeValue.minus(trade.brokerage);
  if (!expectedTotal.equals(trade.totalValue)) {
    throw new StatementError(`total value does not equal trade value and brokerage in "${row[0]}".`);
  }
  if (trade.quantity.times(trade.price).minus(trade.tradeValue).abs().greaterThan(trade.quantity.times(PRICE_TOLERANCE).plus("0.01"))) {
    throw new StatementError(`units x price does not match trade value in "${row[0]}".`);
  }
  if (trade.gst.greaterThan(trade.brokerage)) throw new StatementError(`GST above brokerage in "${row[0]}".`);
  return trade;
}

function checkSubTotal(code: string, rows: readonly StatementTrade[], brokerage: Decimal, gst: Decimal, total: Decimal): void {
  if (rows.length === 0) throw new StatementError(`the ${code} table has no trades.`);
  const sum = (pick: (t: StatementTrade) => Decimal) => rows.reduce((s, t) => s.plus(pick(t)), toDecimal(0));
  if (!sum((t) => t.brokerage).equals(brokerage) || !sum((t) => t.gst).equals(gst) || !sum((t) => t.totalValue).equals(total)) {
    throw new StatementError(`the ${code} rows do not add up to its Sub Total.`);
  }
}

function single(lines: readonly { text: string }[], pattern: RegExp, label: string): Decimal {
  const matches = lines.map((l) => pattern.exec(l.text)).filter((m) => m !== null);
  if (matches.length !== 1) throw new StatementError(`expected one "${label}" line, found ${matches.length}.`);
  return money(matches[0]![1]!);
}

function fullDate(day: string, month: string, year: string): PlainDate {
  const m = FULL_MONTHS[month];
  if (m === undefined) throw new StatementError(`unknown month "${month}" in the statement period.`);
  return safeDate(Number(year), m, Number(day), `${day} ${month} ${year}`);
}

function safeDate(year: number, month: number, day: number, source: string): PlainDate {
  try {
    return dateFromParts(year, month, day);
  } catch {
    throw new StatementError(`"${source}" has an impossible date.`);
  }
}
