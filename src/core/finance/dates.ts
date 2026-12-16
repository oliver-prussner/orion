/**
 * Plain calendar dates ("2026-12-16") for trading and reporting dates
 * (CLAUDE.md §5). A PlainDate has no time or time zone; record the exchange or
 * company time zone alongside it where it matters. Timestamps use Date in UTC.
 */
export type PlainDate = string & { readonly __brand: "PlainDate" };

export class InvalidDateError extends Error {
  constructor(value: unknown, reason: string) {
    super(`Invalid date ${JSON.stringify(String(value))}: ${reason}`);
    this.name = "InvalidDateError";
  }
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, "0");
}

/** Builds a date from parts; month is 1-12. Throws on impossible dates. */
export function dateFromParts(year: number, month: number, day: number): PlainDate {
  if (!Number.isInteger(year) || year < 1 || year > 9999) {
    throw new InvalidDateError(`${year}-${month}-${day}`, "year must be 1-9999");
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new InvalidDateError(`${year}-${month}-${day}`, "month must be 1-12");
  }
  if (!Number.isInteger(day) || day < 1 || day > daysInMonth(year, month)) {
    throw new InvalidDateError(`${year}-${month}-${day}`, "day does not exist in that month");
  }
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}` as PlainDate;
}

/** Parses "YYYY-MM-DD", rejecting other formats and impossible dates such as 2025-02-29. */
export function plainDate(value: string): PlainDate {
  const match = ISO_DATE.exec(value);
  if (!match) throw new InvalidDateError(value, "expected YYYY-MM-DD");
  return dateFromParts(Number(match[1]), Number(match[2]), Number(match[3]));
}

export function dateParts(date: PlainDate): { year: number; month: number; day: number } {
  const [y, m, d] = date.split("-");
  return { year: Number(y), month: Number(m), day: Number(d) };
}

function toUtcMs(date: PlainDate): number {
  const { year, month, day } = dateParts(date);
  return Date.UTC(year, month - 1, day);
}

function fromUtcMs(ms: number): PlainDate {
  const d = new Date(ms);
  return dateFromParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function addDays(date: PlainDate, days: number): PlainDate {
  if (!Number.isInteger(days)) throw new InvalidDateError(date, "days must be a whole number");
  return fromUtcMs(toUtcMs(date) + days * MS_PER_DAY);
}

/**
 * Adds calendar months. If the day does not exist in the target month it is
 * clamped to the month's last day: 31 Jan + 1 month = 28 Feb (29 in leap years).
 */
export function addMonths(date: PlainDate, months: number): PlainDate {
  if (!Number.isInteger(months)) throw new InvalidDateError(date, "months must be a whole number");
  const { year, month, day } = dateParts(date);
  const index = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = (index % 12) + 1;
  return dateFromParts(targetYear, targetMonth, Math.min(day, daysInMonth(targetYear, targetMonth)));
}

export function addYears(date: PlainDate, years: number): PlainDate {
  return addMonths(date, years * 12);
}

/** Days from `from` to `to` (negative if `to` is earlier). */
export function daysBetween(from: PlainDate, to: PlainDate): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / MS_PER_DAY);
}

export function compareDates(a: PlainDate, b: PlainDate): -1 | 0 | 1 {
  // ISO dates with four-digit years sort correctly as strings.
  return a < b ? -1 : a > b ? 1 : 0;
}

export function isBefore(a: PlainDate, b: PlainDate): boolean {
  return a < b;
}

export function isAfter(a: PlainDate, b: PlainDate): boolean {
  return a > b;
}

export function maxDate(a: PlainDate, b: PlainDate): PlainDate {
  return a >= b ? a : b;
}

export function minDate(a: PlainDate, b: PlainDate): PlainDate {
  return a <= b ? a : b;
}

/** Last day of the previous calendar year: the base date for year-to-date returns. */
export function endOfPreviousYear(date: PlainDate): PlainDate {
  return dateFromParts(dateParts(date).year - 1, 12, 31);
}

/**
 * The calendar date at instant `now` in an IANA time zone, e.g. the trading date
 * in "Australia/Sydney". `now` is a parameter so the function stays pure.
 */
export function dateInTimeZone(now: Date, timeZone: string): PlainDate {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value;
  return plainDate(`${get("year")}-${get("month")}-${get("day")}`);
}
