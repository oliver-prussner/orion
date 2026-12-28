import type { CurrencyCode } from "./currency";
import { compareDates, type PlainDate } from "./dates";
import type { Decimal } from "./decimal";
import type { DailyValue } from "./valuation";

/**
 * Daily portfolio summary (C3, issue #93): what the holdings were worth at the
 * latest close, how that changed since the previous close (excluding money put
 * in or taken out that day) and which holdings moved most. Pure: built from two
 * `dailyValues` results.
 */

export interface HoldingMove {
  readonly securityId: string;
  /** Close-to-close price change as a fraction. */
  readonly priceChange: Decimal;
  /** Effect on the portfolio value in the base currency: units now x change in close x today's rate. */
  readonly valueChange: Decimal;
  readonly marketValue: Decimal;
}

export interface PortfolioDaySummary {
  readonly baseCurrency: CurrencyCode;
  readonly date: PlainDate;
  readonly previousDate: PlainDate;
  readonly value: Decimal;
  readonly previousValue: Decimal;
  readonly costBase: Decimal;
  readonly unrealisedGain: Decimal;
  /** value - previousValue - flow on `date`. */
  readonly change: Decimal;
  /** change / previousValue; null when there was nothing held the day before. */
  readonly changeFraction: Decimal | null;
  /** Largest moves first (by size of value change). */
  readonly movers: readonly HoldingMove[];
  readonly holdingCount: number;
}

export class PortfolioSummaryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PortfolioSummaryError";
  }
}

export function summarisePortfolioDay(baseCurrency: CurrencyCode, previous: DailyValue, current: DailyValue, maxMovers = 3): PortfolioDaySummary {
  if (compareDates(previous.date, current.date) >= 0) throw new PortfolioSummaryError("The previous day must come before the current day");
  if (current.value === null || previous.value === null) {
    const missing = [...new Set([...current.missingPrices, ...previous.missingPrices])];
    throw new PortfolioSummaryError(`No price for ${missing.length} holding${missing.length === 1 ? "" : "s"} on ${current.value === null ? current.date : previous.date}`);
  }
  const change = current.value.minus(previous.value).minus(current.flow);
  const before = new Map(previous.holdings.map((h) => [h.securityId, h]));
  const movers: HoldingMove[] = [];
  for (const h of current.holdings) {
    const p = before.get(h.securityId);
    if (!p?.price || !h.price || h.marketValue === null || p.price.close.isZero() || h.price.close.isZero()) continue;
    if (p.price.currency !== h.price.currency) continue;
    const rate = h.marketValue.dividedBy(h.quantity.times(h.price.close));
    movers.push({
      securityId: h.securityId,
      priceChange: h.price.close.dividedBy(p.price.close).minus(1),
      valueChange: h.quantity.times(h.price.close.minus(p.price.close)).times(rate),
      marketValue: h.marketValue,
    });
  }
  movers.sort((a, b) => b.valueChange.abs().comparedTo(a.valueChange.abs()) || a.securityId.localeCompare(b.securityId));
  return {
    baseCurrency,
    date: current.date,
    previousDate: previous.date,
    value: current.value,
    previousValue: previous.value,
    costBase: current.costBase,
    unrealisedGain: current.value.minus(current.costBase),
    change,
    changeFraction: previous.value.isZero() ? null : change.dividedBy(previous.value),
    movers: movers.slice(0, maxMovers),
    holdingCount: current.holdings.length,
  };
}

/**
 * The same summary over a longer stretch: from the first day given to the last,
 * leaving out money put in or taken out on the days after the first. `days`
 * holds every calendar day between the two (dailyValues over calendarDays).
 */
export function summarisePortfolioPeriod(baseCurrency: CurrencyCode, days: readonly DailyValue[], maxMovers = 3): PortfolioDaySummary {
  if (days.length < 2) throw new PortfolioSummaryError("A period needs at least two days");
  const last = days.at(-1)!;
  const flow = days.slice(1).reduce((sum, d) => sum.plus(d.flow), last.flow.minus(last.flow));
  return summarisePortfolioDay(baseCurrency, days[0]!, { ...last, flow }, maxMovers);
}

/** Latest date with a close and the trading date before it, from the dates closes exist on. */
export function lastTwoTradingDates(closeDates: Iterable<PlainDate>, onOrBefore: PlainDate): [PlainDate, PlainDate] | null {
  const dates = [...new Set(closeDates)].filter((d) => compareDates(d, onOrBefore) <= 0).sort(compareDates);
  if (dates.length < 2) return null;
  return [dates.at(-2)!, dates.at(-1)!];
}

