import { isBefore, type PlainDate } from "./dates";
import { toDecimal, type Decimal } from "./decimal";
import type { DatedReturn, Valuation } from "./returns";

/**
 * Portfolio risk measures (roadmap D2, issue #113). Pure, decimal only.
 * Inputs are periodic returns, usually from `dailyReturns`. Annualising needs the
 * number of return periods in a year: 252 for trading days, 365 for calendar-day
 * series (where weekends show as zero returns), 12 for months. Standard deviations
 * are sample statistics (divided by n - 1).
 */

export class RiskError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RiskError";
  }
}

function checkPeriods(periodsPerYear: number): void {
  if (!Number.isInteger(periodsPerYear) || periodsPerYear <= 0) throw new RiskError("Periods per year must be a positive whole number.");
}

function mean(values: readonly Decimal[]): Decimal {
  return values.reduce((sum, v) => sum.plus(v), toDecimal(0)).dividedBy(values.length);
}

/** Sample variance (n - 1). Needs at least two values. */
function sampleVariance(values: readonly Decimal[]): Decimal {
  if (values.length < 2) throw new RiskError("Need at least two returns.");
  const m = mean(values);
  return values.reduce((sum, v) => sum.plus(v.minus(m).pow(2)), toDecimal(0)).dividedBy(values.length - 1);
}

/** Annualised volatility: sample standard deviation of the returns x sqrt(periods per year). */
export function volatility(returns: readonly DatedReturn[], periodsPerYear: number): Decimal {
  checkPeriods(periodsPerYear);
  return sampleVariance(returns.map((r) => r.value)).times(periodsPerYear).sqrt();
}

/** Growth of 1 invested at `start`, compounding each return in turn. */
export function growthIndex(start: PlainDate, returns: readonly DatedReturn[]): Valuation[] {
  const index: Valuation[] = [{ date: start, value: toDecimal(1) }];
  for (const r of returns) {
    const previous = index.at(-1)!;
    if (!isBefore(previous.date, r.date)) throw new RiskError("Returns must be in date order and after the start date.");
    index.push({ date: r.date, value: previous.value.times(r.value.plus(1)) });
  }
  return index;
}

export interface Drawdown {
  /** Largest fall from a previous high, as a negative fraction (-0.2 = 20% down). Zero if the series never fell. */
  readonly depth: Decimal;
  readonly peakDate: PlainDate;
  readonly troughDate: PlainDate;
  /** First date back at or above the peak, or null if not yet recovered. */
  readonly recoveryDate: PlainDate | null;
}

/**
 * Maximum drawdown of a value series. Use a growth index (not raw portfolio
 * values) so deposits and withdrawals do not count as gains or losses.
 */
export function maxDrawdown(series: readonly Valuation[]): Drawdown {
  if (series.length === 0) throw new RiskError("Need at least one value.");
  let peak = series[0]!;
  let worst: Drawdown = { depth: toDecimal(0), peakDate: peak.date, troughDate: peak.date, recoveryDate: null };
  let worstPeakValue = peak.value;
  for (const point of series) {
    if (!point.value.greaterThan(0)) throw new RiskError(`Value on ${point.date} must be above zero.`);
    if (point.value.greaterThanOrEqualTo(peak.value)) {
      peak = point;
      continue;
    }
    const depth = point.value.dividedBy(peak.value).minus(1);
    if (depth.lessThan(worst.depth)) {
      worst = { depth, peakDate: peak.date, troughDate: point.date, recoveryDate: null };
      worstPeakValue = peak.value;
    }
  }
  if (worst.depth.isZero()) return worst;
  const recovered = series.find((p) => isBefore(worst.troughDate, p.date) && p.value.greaterThanOrEqualTo(worstPeakValue));
  return { ...worst, recoveryDate: recovered?.date ?? null };
}

/** Pairs two return series by date; dates missing from either side are dropped. */
function aligned(portfolio: readonly DatedReturn[], benchmark: readonly DatedReturn[]): { p: Decimal; b: Decimal }[] {
  const byDate = new Map(benchmark.map((r) => [r.date as string, r.value]));
  const pairs = portfolio.flatMap((r) => {
    const b = byDate.get(r.date);
    return b === undefined ? [] : [{ p: r.value, b }];
  });
  if (pairs.length < 2) throw new RiskError("Need at least two dates with both a portfolio and a benchmark return.");
  return pairs;
}

/** Beta to a benchmark: covariance(portfolio, benchmark) / variance(benchmark), on dates both have. */
export function beta(portfolio: readonly DatedReturn[], benchmark: readonly DatedReturn[]): Decimal {
  const pairs = aligned(portfolio, benchmark);
  const meanP = mean(pairs.map((x) => x.p));
  const meanB = mean(pairs.map((x) => x.b));
  const covariance = pairs.reduce((sum, x) => sum.plus(x.p.minus(meanP).times(x.b.minus(meanB))), toDecimal(0));
  const variance = pairs.reduce((sum, x) => sum.plus(x.b.minus(meanB).pow(2)), toDecimal(0));
  if (variance.isZero()) throw new RiskError("The benchmark did not move, so beta is undefined.");
  return covariance.dividedBy(variance);
}

/** Annualised tracking error: sample standard deviation of (portfolio - benchmark) x sqrt(periods per year). */
export function trackingError(portfolio: readonly DatedReturn[], benchmark: readonly DatedReturn[], periodsPerYear: number): Decimal {
  checkPeriods(periodsPerYear);
  const differences = aligned(portfolio, benchmark).map((x) => x.p.minus(x.b));
  return sampleVariance(differences).times(periodsPerYear).sqrt();
}
