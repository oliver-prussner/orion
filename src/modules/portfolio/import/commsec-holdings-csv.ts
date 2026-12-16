import { z } from "zod";
import { dateFromParts, toDecimal, type Decimal, type PlainDate } from "@/core/finance";

/**
 * Parser for CommSec's Holdings CSV (Portfolio > Holdings > Download). Used to
 * check Orion's holdings against the broker's, never as a source of trades.
 *
 * Layout (checked against a real download from December 2026):
 *   Account Number: <number>
 *   "Share Holdings    As of 11:54:49 am Sydney Time, 10 Dec. 2026"
 *   Code,Avail Units,Purchase $,Last $,Change $,Chg %,Profit/Loss $,P/L %,Mkt Value $,Wgt %,Value Chg $
 *   CHESS
 *   <one row per holding>
 *   Subtotal,...
 *   Issuer Sponsored Holdings
 *   <rows or "There are no Issuer Sponsored holdings on this account.">
 *   Total,...
 * The account number is read past and never returned.
 */

export class HoldingsCsvError extends Error {
  constructor(message: string) {
    super(`CommSec holdings file: ${message}`);
    this.name = "HoldingsCsvError";
  }
}

export interface BrokerHolding {
  code: string;
  units: Decimal;
  /** CommSec's average purchase price per unit. */
  purchasePrice: Decimal;
  lastPrice: Decimal;
  marketValue: Decimal;
  register: "chess" | "issuer_sponsored";
}

export interface CommsecHoldings {
  asOf: PlainDate;
  holdings: BrokerHolding[];
  totalMarketValue: Decimal;
}

export const MAX_HOLDINGS_CSV_BYTES = 256 * 1024;

const HEADER = "Code,Avail Units,Purchase $,Last $,Change $,Chg %,Profit/Loss $,P/L %,Mkt Value $,Wgt %,Value Chg $";
const AS_OF = /As of .+?, (\d{1,2}) ([A-Z][a-z]{2})\.? (\d{4})/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const signed = /^-?\d+(\.\d+)?$/;
const unsigned = /^\d+(\.\d+)?$/;

const Row = z.object({
  code: z.string().regex(/^[A-Z0-9]{2,6}$/, "code is not an ASX code"),
  units: z.string().regex(/^\d+$/, "units are not a whole number"),
  purchase: z.string().regex(unsigned, "purchase price is not a number"),
  last: z.string().regex(unsigned, "last price is not a number"),
  value: z.string().regex(signed, "market value is not a number"),
});

export function parseCommsecHoldingsCsv(text: string): CommsecHoldings {
  if (text.length > MAX_HOLDINGS_CSV_BYTES) throw new HoldingsCsvError("file is too large to be a holdings download.");
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "");

  const asOfLine = lines.find((l) => l.includes("As of"));
  const asOfMatch = asOfLine ? AS_OF.exec(asOfLine) : null;
  if (!asOfMatch) throw new HoldingsCsvError('no "As of" date line.');
  const month = MONTHS.indexOf(asOfMatch[2]!) + 1;
  if (month === 0) throw new HoldingsCsvError(`unknown month "${asOfMatch[2]}".`);
  let asOf: PlainDate;
  try {
    asOf = dateFromParts(Number(asOfMatch[3]), month, Number(asOfMatch[1]));
  } catch {
    throw new HoldingsCsvError(`"As of" date is not a real date.`);
  }

  const headerIndex = lines.indexOf(HEADER);
  if (headerIndex < 0) throw new HoldingsCsvError("column headings are not the expected ones.");

  const holdings: BrokerHolding[] = [];
  let register: BrokerHolding["register"] | null = null;
  let total: Decimal | null = null;
  for (const line of lines.slice(headerIndex + 1)) {
    if (line === "CHESS") {
      register = "chess";
      continue;
    }
    if (line === "Issuer Sponsored Holdings") {
      register = "issuer_sponsored";
      continue;
    }
    if (line.startsWith("There are no ")) continue;
    const cells = line.split(",");
    if (cells[0] === "Subtotal") continue;
    if (cells[0] === "Total") {
      const value = cells[8] ?? "";
      if (!signed.test(value)) throw new HoldingsCsvError("Total line has no market value.");
      total = toDecimal(value);
      continue;
    }
    if (register === null) throw new HoldingsCsvError(`holding before a CHESS or Issuer Sponsored heading: "${line}".`);
    if (cells.length !== 11) throw new HoldingsCsvError(`expected 11 columns, found ${cells.length}: "${line}".`);
    const parsed = Row.safeParse({ code: cells[0], units: cells[1], purchase: cells[2], last: cells[3], value: cells[8] });
    if (!parsed.success) throw new HoldingsCsvError(`${parsed.error.issues[0]!.message} in "${line}".`);
    const r = parsed.data;
    holdings.push({
      code: r.code,
      units: toDecimal(r.units),
      purchasePrice: toDecimal(r.purchase),
      lastPrice: toDecimal(r.last),
      marketValue: toDecimal(r.value),
      register,
    });
  }
  if (total === null) throw new HoldingsCsvError("no Total line.");
  const sum = holdings.reduce((s, h) => s.plus(h.marketValue), toDecimal(0));
  if (!sum.equals(total)) throw new HoldingsCsvError(`holdings add up to ${sum.toFixed(2)} but Total is ${total.toFixed(2)}.`);
  const codes = new Set(holdings.map((h) => `${h.register}:${h.code}`));
  if (codes.size !== holdings.length) throw new HoldingsCsvError("a code appears twice in one register.");
  return { asOf, holdings, totalMarketValue: total };
}
