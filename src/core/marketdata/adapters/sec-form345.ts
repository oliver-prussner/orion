import { Decimal, plainDate, type PlainDate } from "@/core/finance";
import { ProviderError } from "../errors";

/**
 * SEC's quarterly Insider Transactions Data Sets (D-059): every Form 3, 4 and 5
 * since 2006 as tab-separated tables
 * (www.sec.gov/data-research/sec-markets-data/insider-transactions-data-sets).
 * Used to test the insider-buying rules on the past. Parsing only; the download
 * runs in GitHub Actions. Columns are read by header name.
 */

const bad = (message: string) => new ProviderError("sec-edgar", "invalid_response", `SEC insider data set: ${message}`);

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** "05-MAR-2019" as 2019-03-05. */
export function parseSecDate(text: string): PlainDate | null {
  const m = /^(\d{2})-([A-Z]{3})-(\d{4})$/.exec(text.trim().toUpperCase());
  const month = m ? MONTHS.indexOf(m[2]!) + 1 : 0;
  return m && month > 0 ? plainDate(`${m[3]}-${String(month).padStart(2, "0")}-${m[1]}`) : null;
}

/** An issuer's ticker as typed by the filer, letters and digits only ("NYSE: BRK.B" is BRKB), or null when there is none. */
export function issuerSymbol(text: string): string | null {
  if (/^\W*N\/A\W*$/i.test(text)) return null;
  const first = text
    .toUpperCase()
    .replace(/["'()[\]]/g, " ")
    .replace(/\b(NYSE|NASDAQ|AMEX|OTCBB|OTCQB|OTCQX|OTC|NYSEMKT|NYSEARCA)\b\s*(MKT|AMERICAN|ARCA)?\s*[:\-/]?/g, " ")
    .trim()
    .split(/[\s,;/]+/)[0]!
    .replace(/[^A-Z0-9]/g, "");
  return /^[A-Z][A-Z0-9]{0,6}$/.test(first) && !["NONE", "NA", "NULL", "TBD", "PRIVATE"].includes(first) ? first : null;
}

export interface InsiderSubmission {
  readonly accession: string;
  readonly filedOn: PlainDate;
  /** CIK without leading zeros. */
  readonly cik: string;
  readonly symbol: string | null;
  /** "3", "4", "5" or with "/A". */
  readonly form: string;
}

/** On-market purchases ("P") reported in one Form 4. */
export interface InsiderPurchaseTotals {
  readonly accession: string;
  readonly shares: Decimal;
  readonly valueUsd: Decimal;
}

async function* rows(lines: AsyncIterable<string> | Iterable<string>, table: string, columns: readonly string[]): AsyncGenerator<string[]> {
  let at: number[] | null = null;
  for await (const line of lines) {
    const cells = line.split("\t");
    if (!at) {
      const header = cells.map((c) => c.trim().toUpperCase());
      at = columns.map((c) => header.indexOf(c));
      const missing = columns.filter((_, i) => at![i] === -1);
      if (missing.length > 0) throw bad(`${table} has no column ${missing.join(", ")}`);
      continue;
    }
    if (line.trim()) yield at.map((i) => (cells[i] ?? "").trim());
  }
  if (!at) throw bad(`${table} is empty`);
}

/** SUBMISSION.tsv. Rows without a readable filing date are left out. */
export async function readInsiderSubmissions(lines: AsyncIterable<string> | Iterable<string>): Promise<InsiderSubmission[]> {
  const out: InsiderSubmission[] = [];
  for await (const [accession, filed, form, cik, symbol] of rows(lines, "SUBMISSION", ["ACCESSION_NUMBER", "FILING_DATE", "DOCUMENT_TYPE", "ISSUERCIK", "ISSUERTRADINGSYMBOL"])) {
    const filedOn = parseSecDate(filed!);
    if (filedOn && cik) out.push({ accession: accession!, filedOn, cik: cik.replace(/^0+/, ""), symbol: issuerSymbol(symbol!), form: form!.toUpperCase() });
  }
  return out;
}

/** REPORTINGOWNER.tsv: the first owner of each filing by a director or officer, by accession number. */
export async function readInsiderOwners(lines: AsyncIterable<string> | Iterable<string>): Promise<Map<string, string>> {
  const first = new Map<string, string>();
  const insiders = new Set<string>();
  for await (const [accession, owner, relationship] of rows(lines, "REPORTINGOWNER", ["ACCESSION_NUMBER", "RPTOWNERCIK", "RPTOWNER_RELATIONSHIP"])) {
    if (!first.has(accession!)) first.set(accession!, owner!);
    if (/director|officer/i.test(relationship!)) insiders.add(accession!);
  }
  return new Map([...first].filter(([a]) => insiders.has(a)));
}

/** NONDERIV_TRANS.tsv: shares bought on market and what was paid, by filing. Purchases without a price are left out. */
export async function readInsiderPurchases(lines: AsyncIterable<string> | Iterable<string>): Promise<Map<string, InsiderPurchaseTotals>> {
  const out = new Map<string, InsiderPurchaseTotals>();
  const decimal = /^\d+(\.\d+)?$/;
  for await (const [accession, code, shares, price] of rows(lines, "NONDERIV_TRANS", ["ACCESSION_NUMBER", "TRANS_CODE", "TRANS_SHARES", "TRANS_PRICEPERSHARE"])) {
    if (code !== "P" || !decimal.test(shares!) || !decimal.test(price!)) continue;
    const s = new Decimal(shares!);
    const value = s.times(price!);
    if (!value.greaterThan(0)) continue;
    const before = out.get(accession!);
    out.set(accession!, { accession: accession!, shares: s.plus(before?.shares ?? 0), valueUsd: value.plus(before?.valueUsd ?? 0) });
  }
  return out;
}
