/**
 * Closing prices from SEC's fails-to-deliver files (D-059): twice a month SEC
 * publishes, for every US security with undelivered shares on a day, its CUSIP,
 * ticker and the closing price of the day before
 * (www.sec.gov/data-research/sec-markets-data/fails-deliver-data). Nearly every
 * listed share appears most weeks, including ones that have since failed or
 * been taken over, and it is US government data with no account or key. Used
 * to test signal rules on the past, and to see roughly where companies nobody
 * follows trade (D-156), two to six weeks late: prices are as traded (not adjusted for
 * splits or dividends), some days are missing, and SEC does not vouch for them.
 *
 * Layout, separated by "|": settlement date (YYYYMMDD), CUSIP, symbol,
 * quantity, description, price ("." when there is none).
 */

import { inflateRawSync } from "node:zlib";
import { plainDate, type PlainDate } from "@/core/finance";
import { ProviderError } from "../errors";
import { fetchProviderBytes } from "../http";
import { SEC_PROVIDER_ID, type SecEdgarProviderOptions } from "./sec-edgar";

/** Days since 1 January 1970. */
export type EpochDay = number;

const DAY_MS = 86_400_000;

export function epochDay(date: string): EpochDay {
  return Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
}

export function dayToDate(day: EpochDay): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** The weekday before a day. Market holidays are not known, so a close can be dated to a holiday just after it. */
export function previousWeekday(day: EpochDay): EpochDay {
  const weekday = (day + 4) % 7; // 0 is Sunday
  return day - (weekday === 1 ? 3 : weekday === 0 ? 2 : 1);
}

export interface FailsPrice {
  readonly cusip: string;
  /** Letters and digits only, as SEC writes it here (BRKB). */
  readonly symbol: string;
  /** Day of the closing price: the weekday before settlement. */
  readonly day: EpochDay;
  /** Price in ten-thousandths of a dollar: a whole number, so millions of rows stay exact and small. */
  readonly price: number;
}

const PRICE = /^(\d{0,7})(?:\.(\d{1,}))?$/;

/** One line of the file, or null for the header, the trailer and rows without a usable price. */
export function parseFailsLine(line: string): FailsPrice | null {
  const cells = line.split("|");
  if (cells.length < 6 || !/^\d{8}$/.test(cells[0]!)) return null;
  // Descriptions can hold a "|", so the price is the last cell.
  const m = PRICE.exec(cells.at(-1)!.trim());
  if (!m || (!m[1] && !m[2])) return null;
  const price = Number(m[1] || "0") * 10_000 + Number((m[2] ?? "").padEnd(4, "0").slice(0, 4));
  if (price <= 0) return null;
  const d = cells[0]!;
  return {
    cusip: cells[1]!.trim(),
    symbol: cells[2]!.toUpperCase().replace(/[^A-Z0-9]/g, ""),
    day: previousWeekday(epochDay(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`)),
    price,
  };
}

/** Half a month of closes: "202611b" is 16 to 30 November 2026. */
export type FailsHalf = string;

export const failsHalfOf = (day: PlainDate): FailsHalf => `${day.slice(0, 4)}${day.slice(5, 7)}${Number(day.slice(8)) <= 15 ? "a" : "b"}`;

const halfBefore = (half: FailsHalf): FailsHalf => {
  if (half.endsWith("b")) return `${half.slice(0, 6)}a`;
  const [year, month] = [Number(half.slice(0, 4)), Number(half.slice(4, 6))];
  return month === 1 ? `${year - 1}12b` : `${year}${String(month - 1).padStart(2, "0")}b`;
};

/** The files that could be out and not read yet, newest first: SEC takes two to four weeks, so at most the last five halves. */
export function failsHalvesToTry(today: PlainDate, readTo: PlainDate | null): FailsHalf[] {
  const out: FailsHalf[] = [];
  for (let half = failsHalfOf(today); out.length < 5 && (readTo === null || half > failsHalfOf(readTo)); half = halfBefore(half)) out.push(half);
  return out;
}

/** The one file inside a zip. Sizes come from the central directory, which every zip has. */
export function onlyFileInZip(zip: Buffer): Buffer {
  const bad = (why: string) => new ProviderError(SEC_PROVIDER_ID, "invalid_response", `fails-to-deliver file: ${why}`);
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > zip.length) throw bad("not a zip");
  if (zip.readUInt16LE(end + 10) !== 1) throw bad("expected one file in the zip");
  const central = zip.readUInt32LE(end + 16);
  if (central + 46 > zip.length || zip.readUInt32LE(central) !== 0x02014b50) throw bad("unreadable zip directory");
  const [method, size, local] = [zip.readUInt16LE(central + 10), zip.readUInt32LE(central + 20), zip.readUInt32LE(central + 42)];
  if (local + 30 > zip.length) throw bad("unreadable zip entry");
  const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
  const data = zip.subarray(start, start + size);
  if (method === 0) return data;
  if (method !== 8) throw bad(`unknown compression ${method}`);
  try {
    return inflateRawSync(data, { maxOutputLength: 100_000_000 });
  } catch (error) {
    throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", "fails-to-deliver file: damaged zip", { cause: error });
  }
}

/** The newest close of each symbol in a file; throws when no line can be read, so a changed layout is noticed. */
export function newestCloses(text: string): Map<string, { close: string; on: PlainDate }> {
  const newest = new Map<string, FailsPrice>();
  for (const line of text.split(/\r?\n/)) {
    const row = parseFailsLine(line);
    if (!row) continue;
    const held = row.symbol && newest.get(row.symbol);
    if (row.symbol && (!held || held.day < row.day)) newest.set(row.symbol, row);
  }
  if (newest.size === 0) throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", "fails-to-deliver file: no line could be read");
  return new Map([...newest].map(([symbol, r]) => [symbol, { close: `${Math.floor(r.price / 10_000)}.${String(r.price % 10_000).padStart(4, "0")}`, on: plainDate(dayToDate(r.day)) }]));
}

/** One file's closes; null when SEC has not published it. Not kept in the raw store: SEC keeps every file since 2004. */
export async function fetchFailsCloses(options: Pick<SecEdgarProviderOptions, "userAgent" | "fetchImpl">, half: FailsHalf): Promise<Map<string, { close: string; on: PlainDate }> | null> {
  // Two of the 2026 files are under "other".
  for (const folder of ["data/fails-deliver-data", "data/other/fails-deliver-data"]) {
    const url = `https://www.sec.gov/files/${folder}/cnsfails${half}.zip`;
    try {
      const { body } = await fetchProviderBytes(SEC_PROVIDER_ID, url, `GET ${url.replace("https://", "")}`, { fetchImpl: options.fetchImpl, headers: { "User-Agent": options.userAgent } });
      return newestCloses(onlyFileInZip(body).toString("latin1"));
    } catch (error) {
      // SEC answers 403 or 404 for a file that isn't there.
      if (!(error instanceof ProviderError && (error.kind === "not_found" || error.kind === "unauthorised"))) throw error;
    }
  }
  return null;
}
