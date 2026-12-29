import { addDays, addMonths, dateParts, type PlainDate } from "@/core/finance";

/**
 * When published research should be reviewed (roadmap C9, issue #106).
 *
 * After results, when the company's reporting rhythm is known from its stored
 * statements: the first period end after publication, plus the time companies
 * have to report (ASX half-year and preliminary final reports are due within
 * two months of the period end; US 10-Q and 10-K within 40 to 90 days), so
 * two months, then a week to read them. Otherwise a fixed interval (default six
 * months). Always an estimate: ollie can change it when publishing.
 */

export const RESULTS_LAG_MONTHS = 2;
export const READING_DAYS = 7;
export const DEFAULT_REVIEW_INTERVAL_MONTHS = 6;

export interface ReviewDate {
  readonly date: PlainDate;
  readonly basis: "after_results" | "interval";
  /** Plain-language reason shown beside the date. */
  readonly reason: string;
}

function isMonthEnd(date: PlainDate): boolean {
  const { year, month, day } = dateParts(date);
  return addDays(date, 1) === addMonths(dateFromYearMonth(year, month), 1) && day >= 28;
}

function dateFromYearMonth(year: number, month: number): PlainDate {
  return `${year}-${String(month).padStart(2, "0")}-01` as PlainDate;
}

/** Adds months, keeping month ends at month ends (30 June + 6 months = 31 December). */
export function addMonthsKeepingMonthEnd(date: PlainDate, months: number): PlainDate {
  if (!isMonthEnd(date)) return addMonths(date, months);
  const { year, month } = dateParts(date);
  return addDays(addMonths(dateFromYearMonth(year, month), months + 1), -1);
}

export function defaultReviewDate(
  publishedOn: PlainDate,
  reporting?: { lastPeriodEnd: PlainDate; periodMonths: number } | null,
  intervalMonths: number = DEFAULT_REVIEW_INTERVAL_MONTHS,
): ReviewDate {
  if (reporting && [3, 6, 12].includes(reporting.periodMonths)) {
    // The first period after the last stored one whose results are not out yet at publication.
    const resultsBy = (periodEnd: PlainDate) => addMonthsKeepingMonthEnd(periodEnd, RESULTS_LAG_MONTHS);
    let periodEnd = addMonthsKeepingMonthEnd(reporting.lastPeriodEnd, reporting.periodMonths);
    while (resultsBy(periodEnd) <= publishedOn) periodEnd = addMonthsKeepingMonthEnd(periodEnd, reporting.periodMonths);
    const date = addDays(resultsBy(periodEnd), READING_DAYS);
    return { date, basis: "after_results", reason: `A week after results for the period ending ${periodEnd} are due (by ${resultsBy(periodEnd)}).` };
  }
  return { date: addMonths(publishedOn, intervalMonths), basis: "interval", reason: `${intervalMonths} months after you accept it; no reporting dates are stored for this company.` };
}

const PERIOD_MONTHS = { quarter: 3, half_year: 6, annual: 12 } as const;

/**
 * A company's reporting rhythm from its stored statements: its shortest
 * reporting period and the latest period end of any length. Null when none are stored.
 */
export function reportingRhythm(
  statements: readonly { periodEnd: PlainDate; periodLength: keyof typeof PERIOD_MONTHS }[],
): { lastPeriodEnd: PlainDate; periodMonths: number } | null {
  if (statements.length === 0) return null;
  let lastPeriodEnd = statements[0]!.periodEnd;
  let periodMonths: number = PERIOD_MONTHS[statements[0]!.periodLength];
  for (const s of statements) {
    if (s.periodEnd > lastPeriodEnd) lastPeriodEnd = s.periodEnd;
    periodMonths = Math.min(periodMonths, PERIOD_MONTHS[s.periodLength]);
  }
  return { lastPeriodEnd, periodMonths };
}
