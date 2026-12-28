import { fxRatesRepository } from "@/core/db/repositories/fx-rates";
import { pricesRepository } from "@/core/db/repositories/prices";
import { addDays, calendarDays, currency, dailyValues, PortfolioSummaryError, summarisePortfolioPeriod, type CurrencyCode, type Decimal, type PlainDate } from "@/core/finance";
import { fxLookupFromSeries, priceLookupFromSeries } from "./lookups";
import { PRICE_LOOKBACK_DAYS, type PortfolioDatabase, type PortfolioSnapshot } from "./snapshot";

export interface PortfolioChange {
  readonly currency: CurrencyCode;
  readonly from: PlainDate;
  /** Change in value, leaving out money added or taken out. */
  readonly change: Decimal;
  /** As a fraction of the value at the start; null when nothing was held then. */
  readonly fraction: Decimal | null;
}

/**
 * How the snapshot's holdings changed over its last `days` days, one entry per
 * base currency. A currency is left out when any of its accounts has a ledger
 * problem or a holding without a price at either end: a partial change would
 * mislead. Read only.
 */
export async function portfolioChange(db: PortfolioDatabase, snapshot: PortfolioSnapshot, days: number): Promise<PortfolioChange[]> {
  const from = addDays(snapshot.asOf, -days);
  const lookback = addDays(from, -PRICE_LOOKBACK_DAYS);
  const totals = new Map<CurrencyCode, { change: Decimal; before: Decimal } | null>();
  for (const a of snapshot.accounts) {
    const base = currency(a.account.baseCurrency);
    if (totals.get(base) === null) continue;
    if (a.problem) {
      totals.set(base, null);
      continue;
    }
    const ids = [...new Set(a.events.flatMap((e) => ("securityId" in e && e.securityId ? [e.securityId] : [])))];
    if (ids.length === 0) continue;
    const closes = await pricesRepository(db).closesBetween(ids, lookback, snapshot.asOf);
    const foreign = [...new Set(closes.map((c) => c.currency).filter((c) => c !== base))] as CurrencyCode[];
    const rates = await fxRatesRepository(db).ratesBetween(base, foreign, lookback, snapshot.asOf);
    const values = dailyValues(base, a.events, calendarDays(from, snapshot.asOf), priceLookupFromSeries(closes, PRICE_LOOKBACK_DAYS), fxLookupFromSeries(base, rates, PRICE_LOOKBACK_DAYS));
    if (values.every((v) => v.holdings.length === 0)) continue;
    try {
      const s = summarisePortfolioPeriod(base, values, 0);
      const soFar = totals.get(base);
      totals.set(base, { change: soFar ? soFar.change.plus(s.change) : s.change, before: soFar ? soFar.before.plus(s.previousValue) : s.previousValue });
    } catch (error) {
      if (!(error instanceof PortfolioSummaryError)) throw error;
      totals.set(base, null);
    }
  }
  return [...totals].flatMap(([c, t]) => (t ? [{ currency: c, from, change: t.change, fraction: t.before.isZero() ? null : t.change.dividedBy(t.before) }] : []));
}
