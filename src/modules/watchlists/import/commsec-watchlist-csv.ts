import { isSector, SECTORS } from "@/core/db/repositories/sectors";
import { dateFromParts } from "@/core/finance";
import { EXCHANGE_CURRENCY, isValidCode, isWatchlistExchange, type WatchlistEntry } from "./watchlist-entry";

/**
 * Parser for a CommSec watchlist download (Watchlists > Download as CSV).
 *
 * Layout (checked against a real download from December 2026): one header row
 *   Code,Name,Exch.,Cur.,Last,Change,Chg. %,Pre/Post,Bid,Offer,Open,High,Low,Close,
 *   Volume,Industry,Sector,Status,Notes,Exercise Price,Contract Size,
 *   Open Interest (%),Expiry,Entry Price (editable),Target Price (editable),Date Added
 * then one row per security. Dates are DD/MM/YYYY; "-" or an empty cell means no value.
 *
 * Only the code, name, exchange, currency, entry price, target price, date
 * added and sector are read. The sector is kept only when it is one of the 11
 * GICS sector names Orion uses (issue #187); anything else is ignored. The quote columns (Last, Bid, Close and so on) are CommSec's
 * market data at download time and are ignored: prices come from Orion's price store.
 */

export class WatchlistCsvError extends Error {
  constructor(message: string) {
    super(`CommSec watchlist file: ${message}`);
    this.name = "WatchlistCsvError";
  }
}

export const MAX_WATCHLIST_CSV_BYTES = 256 * 1024;

const REQUIRED = ["Code", "Name", "Exch.", "Cur.", "Entry Price (editable)", "Target Price (editable)", "Date Added"] as const;
const PRICE = /^\d+(\.\d+)?$/;
const DATE = /^(\d{2})\/(\d{2})\/(\d{4})$/;

/** Splits one CSV line, honouring double quotes ("1,013,211" and "" escapes). */
export function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      cells.push(cell);
      cell = "";
    } else cell += c;
  }
  if (quoted) throw new WatchlistCsvError(`unclosed quote in "${line}".`);
  cells.push(cell);
  return cells.map((c) => c.trim());
}

const blank = (value: string) => value === "" || value === "-";

const sectorOf = (value: string | undefined) => {
  if (value === undefined) return null;
  // CommSec writes "Health Care"; tolerate case and spacing differences.
  const match = SECTORS.find((s) => s.toLowerCase() === value.replace(/\s+/g, " ").toLowerCase());
  return match && isSector(match) ? match : null;
};

export function parseCommsecWatchlistCsv(text: string): WatchlistEntry[] {
  if (text.length > MAX_WATCHLIST_CSV_BYTES) throw new WatchlistCsvError("file is too large to be a watchlist download.");
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length === 0) throw new WatchlistCsvError("the file is empty.");

  const header = splitCsvLine(lines[0]!);
  const column = Object.fromEntries(REQUIRED.map((name) => [name, header.indexOf(name)])) as Record<(typeof REQUIRED)[number], number>;
  const missing = REQUIRED.filter((name) => column[name] < 0);
  if (missing.length) throw new WatchlistCsvError(`column headings are not the expected ones (missing ${missing.join(", ")}).`);

  const sectorColumn = header.indexOf("Sector");
  const entries: WatchlistEntry[] = [];
  const seen = new Set<string>();
  for (const line of lines.slice(1)) {
    const cells = splitCsvLine(line);
    if (cells.length !== header.length) throw new WatchlistCsvError(`expected ${header.length} columns, found ${cells.length}: "${line}".`);
    const get = (name: (typeof REQUIRED)[number]) => cells[column[name]]!;
    const code = get("Code").toUpperCase();
    const exchange = get("Exch.").toUpperCase();
    if (!isWatchlistExchange(exchange)) throw new WatchlistCsvError(`${code} is on exchange "${get("Exch.")}"; Orion supports ASX, NASDAQ and NYSE.`);
    if (!isValidCode(exchange, code)) throw new WatchlistCsvError(`"${get("Code")}" is not a valid ${exchange} code.`);
    if (get("Cur.") !== EXCHANGE_CURRENCY[exchange]) throw new WatchlistCsvError(`${code} is priced in "${get("Cur.")}", expected ${EXCHANGE_CURRENCY[exchange]}.`);

    const price = (name: "Entry Price (editable)" | "Target Price (editable)") => {
      const value = get(name).replace(/^\$/, "");
      if (blank(value)) return null;
      if (!PRICE.test(value) || Number(value) === 0) throw new WatchlistCsvError(`${code}: ${name.replace(" (editable)", "").toLowerCase()} "${get(name)}" is not a price.`);
      return value;
    };

    let addedOn: string | null = null;
    const added = get("Date Added");
    if (!blank(added)) {
      const m = DATE.exec(added);
      if (!m) throw new WatchlistCsvError(`${code}: date added "${added}" is not DD/MM/YYYY.`);
      try {
        addedOn = dateFromParts(Number(m[3]), Number(m[2]), Number(m[1]));
      } catch {
        throw new WatchlistCsvError(`${code}: date added "${added}" is not a real date.`);
      }
    }

    const key = `${exchange}:${code}`;
    if (seen.has(key)) throw new WatchlistCsvError(`${code} appears twice.`);
    seen.add(key);
    entries.push({ exchange, code, name: blank(get("Name")) ? null : get("Name"), addedOn, entryPrice: price("Entry Price (editable)"), targetPrice: price("Target Price (editable)"), sector: sectorOf(cells[sectorColumn]) });
  }
  if (entries.length === 0) throw new WatchlistCsvError("no securities in the file.");
  return entries;
}
