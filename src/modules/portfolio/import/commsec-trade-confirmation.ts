import { currency, dateFromParts, toDecimal, type CurrencyCode, type Decimal, type PlainDate } from "@/core/finance";
import { extractPdfCells, groupIntoLines, type PdfTextLine } from "@/core/sources/pdf-text";

/**
 * Parser for CommSec trade confirmations (contract notes): the one-page PDF
 * CommSec emails after each trade, also downloadable under Trading >
 * Confirmations. Works on positioned text lines from `src/core/sources/pdf-text`.
 *
 * Layout (checked against real buy confirmations from March and October 2026):
 * a left column of "LABEL:" / value pairs (DATE, CONFIRMATION NO, TOTAL UNITS,
 * CONSIDERATION (AUD), BROKERAGE & COSTS INCL GST, APPLICATION MONEY, TOTAL COST,
 * TOTAL GST, SETTLEMENT DATE) and a right column with the ASX code and the fills
 * ("UNITS AT PRICE", one row per market trade, up to 12, then AVERAGE PRICE).
 *
 * Anything unexpected throws a TradeConfirmationError naming what was wrong. The
 * parser cross-checks the numbers (fills add up to the total units, the fills'
 * value matches the consideration, consideration plus costs equals the total) so
 * a misread value cannot slip through quietly.
 *
 * Sell confirmations: none were available to check, so the sell wording ("WE HAVE
 * SOLD", "NET PROCEEDS") is an assumption. A sell note that differs fails loudly.
 */

export class TradeConfirmationError extends Error {
  constructor(message: string) {
    super(`CommSec trade confirmation: ${message}`);
    this.name = "TradeConfirmationError";
  }
}

export interface TradeFill {
  units: Decimal;
  price: Decimal;
}

export interface CommsecTradeConfirmation {
  side: "buy" | "sell";
  confirmationNumber: string;
  tradeDate: PlainDate;
  settlementDate: PlainDate;
  /** ASX code as printed, e.g. "VAS". */
  code: string;
  companyName: string;
  securityDescription: string;
  currency: CurrencyCode;
  fills: TradeFill[];
  totalUnits: Decimal;
  averagePrice: Decimal;
  /** Units times price, before brokerage. */
  consideration: Decimal;
  /** "Brokerage & costs incl GST". */
  brokerage: Decimal;
  gst: Decimal;
  applicationMoney: Decimal;
  /** Total cost for a buy, net proceeds for a sell. */
  total: Decimal;
}

/** Cells left of this x (points) are the label column; right of it, the code and fills. */
const RIGHT_COLUMN_X = 360;
/** Consideration may differ from the sum of units x price by rounding of at most one cent. */
const ROUNDING_TOLERANCE = toDecimal("0.01");

/** Status text printed in the right column that can share a line with fills. */
const RIGHT_COLUMN_STATUS = new Set(["ORDER COMPLETED"]);

const CODE = /^[A-Z0-9]{3,6}$/;
const DATE = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const UNITS = /^\d{1,3}(,\d{3})*$|^\d+$/;
const PRICE = /^\d+(\.\d+)?$/;
const DOLLARS = /^\$(\d{1,3}(,\d{3})*|\d+)\.\d{2}$/;

interface Row {
  left: string[];
  right: string[];
}

export function parseCommsecTradeConfirmation(lines: readonly PdfTextLine[]): CommsecTradeConfirmation {
  const rows: Row[] = lines
    .filter((line) => line.page === 1)
    .map((line) => ({
      left: line.cells.filter((c) => c.x < RIGHT_COLUMN_X).map((c) => c.text),
      right: line.cells.filter((c) => c.x >= RIGHT_COLUMN_X).map((c) => c.text),
    }));
  const allText = rows.flatMap((r) => [...r.left, ...r.right]);

  if (!allText.includes("TRADE CONFIRMATION")) {
    throw new TradeConfirmationError('not recognised: no "TRADE CONFIRMATION" heading.');
  }
  const side = readSide(allText);

  const value = (label: string): string => {
    const matches = rows.filter((r) => r.left[0] === label);
    if (matches.length !== 1) {
      throw new TradeConfirmationError(`expected one "${label}" line, found ${matches.length}.`);
    }
    const cell = matches[0]!.left[1];
    if (cell === undefined || matches[0]!.left.length !== 2) {
      throw new TradeConfirmationError(`"${label}" line does not have exactly one value.`);
    }
    return cell;
  };

  const considerationLabel = rows.map((r) => r.left[0]).find((t) => t?.startsWith("CONSIDERATION ("));
  const currencyMatch = considerationLabel?.match(/^CONSIDERATION \(([A-Z]{3})\):$/);
  if (!considerationLabel || !currencyMatch) {
    throw new TradeConfirmationError('no "CONSIDERATION (XXX):" line.');
  }
  const tradeCurrency = currency(currencyMatch[1]!);

  const companyName = value("COMPANY:");
  const securityDescription = value("SECURITY:");
  const tradeDate = readDate(value("DATE:"), "DATE");
  const settlementDate = readDate(value("SETTLEMENT DATE:"), "SETTLEMENT DATE");
  if (settlementDate < tradeDate) {
    throw new TradeConfirmationError(`settlement date ${settlementDate} is before trade date ${tradeDate}.`);
  }
  const confirmationNumber = value("CONFIRMATION NO:");
  if (!/^\d+$/.test(confirmationNumber)) {
    throw new TradeConfirmationError(`confirmation number "${confirmationNumber}" is not a number.`);
  }

  const code = readCode(rows);
  const { fills, averagePrice } = readFills(rows);

  const totalUnits = readUnits(value("TOTAL UNITS:"), "TOTAL UNITS");
  const consideration = readDollars(value(considerationLabel), considerationLabel);
  const brokerage = readDollars(value("BROKERAGE & COSTS INCL GST:"), "BROKERAGE");
  const gst = readDollars(value("TOTAL GST:"), "TOTAL GST");
  const totalLabel = side === "buy" ? "TOTAL COST:" : "NET PROCEEDS:";
  const total = readDollars(value(totalLabel), totalLabel);
  const applicationMoney =
    side === "buy" ? readDollars(value("APPLICATION MONEY:"), "APPLICATION MONEY") : toDecimal(0);

  // Cross-checks.
  const fillUnits = fills.reduce((s, f) => s.plus(f.units), toDecimal(0));
  if (!fillUnits.equals(totalUnits)) {
    throw new TradeConfirmationError(`fills add up to ${fillUnits} units but TOTAL UNITS is ${totalUnits}.`);
  }
  const fillValue = fills.reduce((s, f) => s.plus(f.units.times(f.price)), toDecimal(0));
  if (fillValue.minus(consideration).abs().greaterThan(ROUNDING_TOLERANCE)) {
    throw new TradeConfirmationError(`fills are worth ${fillValue.toFixed(2)} but consideration is ${consideration.toFixed(2)}.`);
  }
  const expectedTotal =
    side === "buy" ? consideration.plus(brokerage).plus(applicationMoney) : consideration.minus(brokerage);
  if (!expectedTotal.equals(total)) {
    throw new TradeConfirmationError(`${totalLabel} ${total.toFixed(2)} does not equal consideration and costs (${expectedTotal.toFixed(2)}).`);
  }
  if (gst.greaterThan(brokerage)) {
    throw new TradeConfirmationError(`GST ${gst.toFixed(2)} is more than brokerage ${brokerage.toFixed(2)}.`);
  }
  if (!applicationMoney.isZero()) {
    throw new TradeConfirmationError("application money is not zero; this kind of trade is not supported yet.");
  }

  return {
    side,
    confirmationNumber,
    tradeDate,
    settlementDate,
    code,
    companyName,
    securityDescription,
    currency: tradeCurrency,
    fills,
    totalUnits,
    averagePrice,
    consideration,
    brokerage,
    gst,
    applicationMoney,
    total,
  };
}

/** The fields of a buy or sell ledger transaction, before the security is matched to the security master. */
export interface TradeTransactionDraft {
  type: "buy" | "sell";
  code: string;
  tradeDate: PlainDate;
  settlementDate: PlainDate;
  quantity: string;
  price: string;
  amount: string;
  fees: string;
  currency: CurrencyCode;
  externalReference: string;
}

/**
 * Maps a confirmation to ledger fields: amount is the consideration, fees the
 * brokerage including GST, price the average price, and the confirmation number
 * becomes the external reference used for duplicate detection.
 */
export function toTradeTransactionDraft(note: CommsecTradeConfirmation): TradeTransactionDraft {
  return {
    type: note.side,
    code: note.code,
    tradeDate: note.tradeDate,
    settlementDate: note.settlementDate,
    quantity: note.totalUnits.toString(),
    price: note.averagePrice.toString(),
    amount: note.consideration.toFixed(2),
    fees: note.brokerage.toFixed(2),
    currency: note.currency,
    externalReference: `commsec:${note.confirmationNumber}`,
  };
}

function readSide(text: readonly string[]): "buy" | "sell" {
  const bought = text.includes("WE HAVE BOUGHT THE FOLLOWING SECURITIES FOR YOU");
  const sold = text.includes("WE HAVE SOLD THE FOLLOWING SECURITIES FOR YOU");
  const buyFlag = text.includes("BUY");
  const sellFlag = text.includes("SELL");
  if (bought && !sold && buyFlag && !sellFlag) return "buy";
  if (sold && !bought && sellFlag && !buyFlag) return "sell";
  throw new TradeConfirmationError("cannot tell whether this is a buy or a sell.");
}

function readCode(rows: readonly Row[]): string {
  const start = rows.findIndex((r) => r.left[0] === "COMPANY:");
  const end = rows.findIndex((r) => r.left[0] === "DATE:");
  if (start < 0 || end < start) throw new TradeConfirmationError("COMPANY and DATE lines not found in order.");
  const codes = rows
    .slice(start, end)
    .flatMap((r) => r.right)
    .filter((t) => CODE.test(t));
  if (codes.length !== 1) throw new TradeConfirmationError(`expected one security code, found ${codes.length}.`);
  return codes[0]!;
}

function readFills(rows: readonly Row[]): { fills: TradeFill[]; averagePrice: Decimal } {
  const start = rows.findIndex((r) => r.right.includes("UNITS AT PRICE"));
  const end = rows.findIndex((r) => r.right.includes("AVERAGE PRICE:"));
  if (start < 0 || end <= start) throw new TradeConfirmationError("UNITS AT PRICE and AVERAGE PRICE not found in order.");
  const avgRow = rows[end]!.right.filter((t) => !RIGHT_COLUMN_STATUS.has(t));
  const avg = avgRow[avgRow.indexOf("AVERAGE PRICE:") + 1];
  if (avgRow.length !== 2 || avg === undefined || !PRICE.test(avg)) {
    throw new TradeConfirmationError("AVERAGE PRICE has no single price.");
  }

  const fills: TradeFill[] = [];
  for (const row of rows.slice(start + 1, end)) {
    const cells = row.right.filter((t) => !RIGHT_COLUMN_STATUS.has(t));
    if (cells.length === 0) continue;
    const [units, price] = cells;
    if (cells.length !== 2 || !UNITS.test(units!) || !PRICE.test(price!)) {
      throw new TradeConfirmationError(`unexpected text among the fills: "${cells.join(" ")}".`);
    }
    fills.push({ units: readUnits(units!, "fill units"), price: toDecimal(price!) });
  }
  if (fills.length === 0) throw new TradeConfirmationError("no fills under UNITS AT PRICE.");
  if (fills.length > 12) throw new TradeConfirmationError(`${fills.length} fills; CommSec lists at most 12.`);
  return { fills, averagePrice: toDecimal(avg) };
}

function readDate(text: string, label: string): PlainDate {
  const m = DATE.exec(text);
  if (!m) throw new TradeConfirmationError(`${label} "${text}" is not dd/mm/yyyy.`);
  try {
    return dateFromParts(Number(m[3]), Number(m[2]), Number(m[1]));
  } catch {
    throw new TradeConfirmationError(`${label} "${text}" is not a real date.`);
  }
}

function readUnits(text: string, label: string): Decimal {
  if (!UNITS.test(text)) throw new TradeConfirmationError(`${label} "${text}" is not a whole number of units.`);
  const units = toDecimal(text.replaceAll(",", ""));
  if (units.lessThanOrEqualTo(0)) throw new TradeConfirmationError(`${label} must be positive.`);
  return units;
}

function readDollars(text: string, label: string): Decimal {
  if (!DOLLARS.test(text)) throw new TradeConfirmationError(`${label} "${text}" is not a dollar amount.`);
  return toDecimal(text.slice(1).replaceAll(",", ""));
}

/** Reads a confirmation PDF (size-limited) and parses it. */
export async function parseCommsecTradeConfirmationPdf(bytes: Uint8Array): Promise<CommsecTradeConfirmation> {
  const cells = await extractPdfCells(bytes, { maxBytes: MAX_CONFIRMATION_BYTES, maxPages: 2 });
  return parseCommsecTradeConfirmation(groupIntoLines(cells));
}

/** Real confirmations are about 15 KB; anything near this limit is not one. */
export const MAX_CONFIRMATION_BYTES = 1024 * 1024;
