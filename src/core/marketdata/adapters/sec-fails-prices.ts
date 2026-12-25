/**
 * Closing prices from SEC's fails-to-deliver files (D-059): twice a month SEC
 * publishes, for every US security with undelivered shares on a day, its CUSIP,
 * ticker and the closing price of the day before
 * (www.sec.gov/data-research/sec-markets-data/fails-deliver-data). Nearly every
 * listed share appears most weeks, including ones that have since failed or
 * been taken over, and it is US government data with no account or key. Used
 * only to test signal rules on the past: prices are as traded (not adjusted for
 * splits or dividends), some days are missing, and SEC does not vouch for them.
 *
 * Layout, separated by "|": settlement date (YYYYMMDD), CUSIP, symbol,
 * quantity, description, price ("." when there is none).
 */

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
