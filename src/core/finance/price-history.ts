import { addMonths, isAfter, type PlainDate } from "./dates";
import type { Decimal } from "./decimal";
import { priceChange, type PriceChange } from "./price-change";

/**
 * Summary of one security's stored closes (roadmap B1, issue #24): latest,
 * range, and price changes over whole-month periods. Prices only, no
 * dividends; closes are as reported, so a split inside a period distorts it.
 */

export interface DatedClose {
  readonly date: PlainDate;
  readonly close: Decimal;
}

export interface PeriodChange {
  readonly months: number;
  /** The last close on or before the period start. */
  readonly from: DatedClose;
  readonly change: PriceChange;
}

export interface PriceHistorySummary {
  readonly first: DatedClose;
  readonly latest: DatedClose;
  /** Highest and lowest close in the history (earliest date on ties). */
  readonly high: DatedClose;
  readonly low: DatedClose;
  /** Only periods the history fully covers. */
  readonly changes: readonly PeriodChange[];
}

/** Null when there are no closes. Closes may come in any order; one per date. */
export function summarisePriceHistory(closes: readonly DatedClose[], periodsInMonths: readonly number[] = [1, 3, 6, 12]): PriceHistorySummary | null {
  if (closes.length === 0) return null;
  const sorted = [...closes].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.date === sorted[i - 1]!.date) throw new RangeError(`two closes on ${sorted[i]!.date}`);
  }
  const first = sorted[0]!;
  const latest = sorted[sorted.length - 1]!;
  let high = first;
  let low = first;
  for (const c of sorted) {
    if (c.close.greaterThan(high.close)) high = c;
    if (c.close.lessThan(low.close)) low = c;
  }
  const changes: PeriodChange[] = [];
  for (const months of periodsInMonths) {
    const start = addMonths(latest.date, -months);
    if (isAfter(first.date, start)) continue;
    // Last close on or before the start.
    let from = first;
    for (const c of sorted) {
      if (isAfter(c.date, start)) break;
      from = c;
    }
    if (from.close.isZero()) continue;
    changes.push({ months, from, change: priceChange(from.close, latest.close) });
  }
  return { first, latest, high, low, changes };
}
