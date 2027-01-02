import {
  addMonths,
  endOfPreviousYear,
  InvalidDateError,
  isAfter,
  isBefore,
  type PlainDate,
} from "./dates";

/** Reporting periods offered across Orion (portfolio performance, price charts). */
export const PERIOD_CODES = ["1M", "3M", "YTD", "1Y", "ALL"] as const;
export type PeriodCode = (typeof PERIOD_CODES)[number];

export interface PeriodRange {
  readonly period: PeriodCode;
  /**
   * Base date. A return for the period runs from the close on `start` to the close
   * on `end`, so 1M as at 15 March starts on 15 February and YTD starts on
   * 31 December of the previous year.
   */
  readonly start: PlainDate;
  readonly end: PlainDate;
  /** True when the period reaches back before `inception` and was shortened to it. */
  readonly clampedToInception: boolean;
}

export interface PeriodOptions {
  /** The last date of the period (usually the latest close). */
  asOf: PlainDate;
  /** First date data exists for, e.g. a portfolio's first transaction. */
  inception: PlainDate;
}

export function isPeriodCode(value: string): value is PeriodCode {
  return (PERIOD_CODES as readonly string[]).includes(value);
}

function nominalStart(period: PeriodCode, asOf: PlainDate, inception: PlainDate): PlainDate {
  switch (period) {
    case "1M":
      return addMonths(asOf, -1);
    case "3M":
      return addMonths(asOf, -3);
    case "1Y":
      return addMonths(asOf, -12);
    case "YTD":
      return endOfPreviousYear(asOf);
    case "ALL":
      return inception;
  }
}

/**
 * Start and end dates for a period. Month arithmetic clamps to month ends
 * (1M as at 31 March starts 28 or 29 February). If the period would start before
 * inception it starts at inception and `clampedToInception` is set, so the UI can
 * say the figure covers a shorter time.
 */
export function periodRange(period: PeriodCode, { asOf, inception }: PeriodOptions): PeriodRange {
  if (isAfter(inception, asOf)) {
    throw new InvalidDateError(inception, `inception is after the as-of date ${asOf}`);
  }
  const start = nominalStart(period, asOf, inception);
  const clamped = isBefore(start, inception);
  return Object.freeze({
    period,
    start: clamped ? inception : start,
    end: asOf,
    clampedToInception: clamped,
  });
}

/**
 * One spelling for a reporting period, so a forecast for "FY27" or "2027" meets
 * the results of "FY2027": "FY 2026" becomes "FY2026", "1H FY26" "H1FY2026".
 */
export function normalisePeriod(label: string): string {
  return label
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/^([12])H/, "H$1")
    .replace(/^(\d{4})$/, "FY$1")
    .replace(/FY(\d{2})$/, "FY20$1");
}
