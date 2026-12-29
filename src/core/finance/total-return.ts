import type { DividendEvent, SplitEvent } from "./calibration";
import { compareDates } from "./dates";
import { toDecimal } from "./decimal";
import type { Valuation } from "./returns";

/**
 * Closes turned into what one share would be worth with its dividends put back
 * into it (D-121): each dividend buys more at the close of its ex-date, or of
 * the next trading day, and a split changes the number of shares. The first
 * close is unchanged. Before tax, brokerage and franking credits.
 */
export function totalReturnSeries(closes: readonly Valuation[], splits: readonly SplitEvent[], dividends: readonly DividendEvent[]): Valuation[] {
  const sorted = [...closes].sort((a, b) => compareDates(a.date, b.date));
  let shares = toDecimal(1);
  return sorted.map((c, i) => {
    const last = sorted[i - 1];
    if (last) {
      const isNew = (e: { exDate: Valuation["date"] }) => compareDates(e.exDate, last.date) > 0 && compareDates(e.exDate, c.date) <= 0;
      // A split on the same day counts first: the dividend is paid on the shares held after it.
      for (const s of splits.filter(isNew)) shares = shares.times(toDecimal(s.to)).dividedBy(toDecimal(s.from));
      if (c.value.greaterThan(0)) for (const d of dividends.filter(isNew)) shares = shares.times(toDecimal(d.amount).dividedBy(c.value).plus(1));
    }
    return { date: c.date, value: c.value.times(shares) };
  });
}
