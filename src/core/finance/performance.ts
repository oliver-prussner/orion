import { daysBetween, type PlainDate } from "./dates";
import { Decimal } from "./decimal";
import { annualise, ReturnError, timeWeightedReturn, xirr, type DatedCashFlow, type ExternalFlow, type Valuation } from "./returns";
import { riskSummary, RiskError, type RiskSummary } from "./risk";
import type { DailyValue } from "./valuation";

/**
 * Portfolio performance over a period (B4, issues #35, #36), from daily values.
 * `days[0]` is the starting point (the close before the period); its own flow is
 * not part of the period. Flows follow D-023: money into the holdings is
 * positive, money out (sales, dividends) negative.
 *
 * Returns are only worked out when every day has a price for every holding.
 * A missing price is never filled with cost or zero, because that would invent
 * a gain or loss.
 */

/** Below this many days a yearly rate is meaningless (a 1% week is 68% a year). */
export const MIN_DAYS_TO_ANNUALISE = 365;
/** XIRR is shown from this many days; it is a yearly rate by construction. */
export const MIN_DAYS_FOR_XIRR = 90;

export interface PerformanceResult {
  readonly from: PlainDate;
  readonly to: PlainDate;
  readonly days: number;
  readonly startValue: Decimal;
  readonly endValue: Decimal;
  /** Money put into the holdings less money taken out (sales after costs, dividends) during the period. */
  readonly netFlows: Decimal;
  /** endValue - startValue - netFlows: price moves plus dividends received, after costs. */
  readonly gain: Decimal;
  /** Time-weighted return for the whole period. */
  readonly timeWeighted: Decimal;
  /** Time-weighted return as a yearly rate; null for periods under a year. */
  readonly timeWeightedAnnualised: Decimal | null;
  /** Money-weighted yearly return; null for short periods or when no rate exists. */
  readonly moneyWeighted: Decimal | null;
  /** Volatility and maximum drawdown (D2); null with under about a month of trading days. */
  readonly risk: RiskSummary | null;
  /** True when the period was shortened to start after the last day without full prices. */
  readonly shortened: boolean;
}

export type PerformanceOutcome =
  | { readonly status: "ok"; readonly result: PerformanceResult }
  | { readonly status: "no_holdings" }
  | { readonly status: "missing_prices"; readonly firstMissingOn: PlainDate; readonly securityIds: readonly string[] };

export interface MeasureOptions {
  /**
   * When some early days lack prices (for example history older than the price
   * provider keeps), measure from the last such day instead of refusing. That day
   * must have a value to start from, so the start is the first fully priced day
   * after the gap. The result says it was shortened.
   */
  readonly startAfterGaps?: boolean;
  /** Closing prices of the account's benchmark, for beta and tracking error. */
  readonly benchmarkCloses?: readonly Valuation[];
}

export function measurePerformance(days: readonly DailyValue[], options: MeasureOptions = {}): PerformanceOutcome {
  // Skip leading days with nothing held and nothing moving (before the first purchase).
  let start = 0;
  while (start + 1 < days.length && days[start]!.holdings.length === 0 && days[start + 1]!.holdings.length === 0 && days[start + 1]!.flow.isZero()) {
    start++;
  }
  const period = days.slice(start);
  if (period.length < 2 || period.every((d) => d.holdings.length === 0)) return { status: "no_holdings" };

  let shortened = false;
  if (options.startAfterGaps) {
    const lastGap = period.findLastIndex((d) => d.value === null);
    if (lastGap >= 0 && period.length - (lastGap + 1) >= 2) {
      period.splice(0, lastGap + 1);
      shortened = true;
    }
  }
  const missing = period.filter((d) => d.value === null);
  if (missing.length > 0) {
    return {
      status: "missing_prices",
      firstMissingOn: missing[0]!.date,
      securityIds: [...new Set(missing.flatMap((d) => d.missingPrices))],
    };
  }

  const valuations: Valuation[] = period.map((d) => ({ date: d.date, value: d.value! }));
  const flows: ExternalFlow[] = period.slice(1).filter((d) => !d.flow.isZero()).map((d) => ({ date: d.date, amount: d.flow }));
  const first = period[0]!;
  const last = period.at(-1)!;
  const startValue = first.value!;
  const endValue = last.value!;
  const netFlows = flows.reduce((sum, f) => sum.plus(f.amount), new Decimal(0));
  const days_ = daysBetween(first.date, last.date);

  const timeWeighted = timeWeightedReturn(valuations, flows);

  let moneyWeighted: Decimal | null = null;
  if (days_ >= MIN_DAYS_FOR_XIRR) {
    const cash: DatedCashFlow[] = [
      ...(startValue.isZero() ? [] : [{ date: first.date, amount: startValue.negated() }]),
      ...flows.map((f) => ({ date: f.date, amount: f.amount.negated() })),
      { date: last.date, amount: endValue },
    ];
    try {
      moneyWeighted = xirr(cash);
    } catch (error) {
      if (!(error instanceof ReturnError)) throw error;
    }
  }

  let risk: RiskSummary | null = null;
  try {
    risk = riskSummary(valuations, flows, { benchmarkCloses: options.benchmarkCloses });
  } catch (error) {
    if (!(error instanceof RiskError || error instanceof ReturnError)) throw error;
  }

  return {
    status: "ok",
    result: {
      from: first.date,
      to: last.date,
      days: days_,
      startValue,
      endValue,
      netFlows,
      gain: endValue.minus(startValue).minus(netFlows),
      timeWeighted,
      timeWeightedAnnualised: days_ >= MIN_DAYS_TO_ANNUALISE ? annualise(timeWeighted, days_) : null,
      moneyWeighted,
      risk,
      shortened,
    },
  };
}
