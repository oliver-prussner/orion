import { dateParts, isBefore, type PlainDate } from "./dates";
import { toDecimal, type Decimal } from "./decimal";
import { dailyReturns, type DatedReturn, type ExternalFlow, type Valuation } from "./returns";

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

/** Trading days in a year, used to annualise daily volatility. */
export const TRADING_DAYS_PER_YEAR = 252;
/** Below this many daily returns (about a month) volatility says little. */
export const MIN_RETURNS_FOR_RISK = 20;

function isWeekend(date: PlainDate): boolean {
  const { year, month, day } = dateParts(date);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return weekday === 0 || weekday === 6;
}

/**
 * Drops Saturday and Sunday valuations from a calendar-day series (keeping the
 * first and last day), so returns are per trading day. A flow on a dropped day
 * moves to the next day kept, which is where its effect on value first shows.
 * Public holidays stay in as zero-return days; that understates volatility a
 * little (about 8 of 252 days a year).
 */
export function tradingDaySeries(valuations: readonly Valuation[], flows: readonly ExternalFlow[]): { valuations: Valuation[]; flows: ExternalFlow[] } {
  const kept = valuations.filter((v, i) => i === 0 || i === valuations.length - 1 || !isWeekend(v.date));
  const moved = new Map<string, Decimal>();
  for (const f of flows) {
    const target = kept.find((v) => !isBefore(v.date, f.date));
    if (!target) throw new RiskError(`Flow on ${f.date} is after the last valuation.`);
    moved.set(target.date, (moved.get(target.date) ?? toDecimal(0)).plus(f.amount));
  }
  return {
    valuations: kept,
    flows: kept.flatMap((v) => (moved.has(v.date) ? [{ date: v.date, amount: moved.get(v.date)! }] : [])),
  };
}

export interface RiskSummary {
  /** Number of daily returns the figures use. */
  readonly returns: number;
  /** Annualised volatility of trading-day returns. */
  readonly volatility: Decimal;
  /** Worst fall of the time-weighted growth index, so deposits and withdrawals do not count. */
  readonly maxDrawdown: Drawdown;
  /** Against the account's benchmark, when one is set and has enough prices on the same days. */
  readonly relative: RelativeRisk | null;
  /** Why `relative` is null when a benchmark was given. */
  readonly relativeNote: string | null;
}

export interface RelativeRisk {
  /** Days with both a portfolio and a benchmark return. */
  readonly days: number;
  readonly beta: Decimal;
  /** Annualised tracking error. */
  readonly trackingError: Decimal;
}

/**
 * Volatility and maximum drawdown of a portfolio from calendar-day valuations
 * and flows (as used for the time-weighted return). Null when there are fewer
 * than `minReturns` trading-day returns.
 */
export function riskSummary(
  valuations: readonly Valuation[],
  flows: readonly ExternalFlow[],
  options: { minReturns?: number; benchmarkCloses?: readonly Valuation[] } = {},
): RiskSummary | null {
  const minReturns = options.minReturns ?? MIN_RETURNS_FOR_RISK;
  const series = tradingDaySeries(valuations, flows);
  if (series.valuations.length < 2) return null;
  const returns = dailyReturns(series.valuations, series.flows);
  if (returns.length < Math.max(2, minReturns)) return null;
  // The growth index starts on the valuation just before the first return.
  const firstIndex = series.valuations.findIndex((v) => v.date === returns[0]!.date);
  const start = series.valuations[firstIndex - 1]!.date;
  return {
    returns: returns.length,
    volatility: volatility(returns, TRADING_DAYS_PER_YEAR),
    maxDrawdown: maxDrawdown(growthIndex(start, returns)),
    ...(options.benchmarkCloses ? relativeRisk(returns, options.benchmarkCloses, minReturns) : { relative: null, relativeNote: null }),
  };
}

/**
 * Beta and tracking error against a benchmark's closing prices (price returns,
 * close to close). Only days with both returns count, so a market holiday drops
 * out. Null with fewer than `minReturns` such days or a benchmark that never moved.
 */
function relativeRisk(
  portfolio: readonly DatedReturn[],
  closes: readonly Valuation[],
  minReturns: number,
): { relative: RelativeRisk | null; relativeNote: string | null } {
  if (closes.length < 2) return { relative: null, relativeNote: "No benchmark prices stored for the period." };
  const benchmark = dailyReturns(closes, []);
  const dates = new Set(benchmark.map((r) => r.date as string));
  const days = portfolio.filter((r) => dates.has(r.date)).length;
  const needed = Math.max(2, minReturns);
  if (days < needed) return { relative: null, relativeNote: `Needs ${needed} days with both a portfolio and a benchmark return; there are ${days}.` };
  try {
    return { relative: { days, beta: beta(portfolio, benchmark), trackingError: trackingError(portfolio, benchmark, TRADING_DAYS_PER_YEAR) }, relativeNote: null };
  } catch (error) {
    if (error instanceof RiskError) return { relative: null, relativeNote: error.message };
    throw error;
  }
}
