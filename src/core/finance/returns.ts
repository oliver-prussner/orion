import { daysBetween, isBefore, type PlainDate } from "./dates";
import { toDecimal, type Decimal } from "./decimal";

/**
 * Portfolio return maths (PRODUCT_SPEC §Portfolio: time-weighted and
 * money-weighted returns, annualised, any date range). Pure, decimal only.
 * Day counts use actual days over a 365-day year.
 */

export class ReturnError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReturnError";
  }
}

export interface Valuation {
  readonly date: PlainDate;
  /** Market value at the close, after any flow on that day. */
  readonly value: Decimal;
}

export interface ExternalFlow {
  readonly date: PlainDate;
  /** Money put into the portfolio (positive) or taken out (negative). */
  readonly amount: Decimal;
}

export interface DatedReturn {
  /** The day the return was earned (from the previous valuation's close to this one). */
  readonly date: PlainDate;
  readonly value: Decimal;
}

/**
 * Return for each valuation day, with that day's external flow treated as
 * arriving at the close: r = (V_end - flow) / V_start - 1. Days that start from
 * a zero value (before the first purchase) have no return and are left out.
 */
export function dailyReturns(valuations: readonly Valuation[], flows: readonly ExternalFlow[]): DatedReturn[] {
  if (valuations.length < 2) throw new ReturnError("Need at least two valuations.");
  for (let i = 1; i < valuations.length; i++) {
    if (!isBefore(valuations[i - 1]!.date, valuations[i]!.date)) throw new ReturnError("Valuations must be in date order without repeats.");
  }
  const byDate = new Map<string, Decimal>();
  const first = valuations[0]!.date;
  const last = valuations.at(-1)!.date;
  for (const f of flows) {
    if (isBefore(f.date, first) || isBefore(last, f.date)) throw new ReturnError(`Flow on ${f.date} is outside the valuation period.`);
    byDate.set(f.date, (byDate.get(f.date) ?? toDecimal(0)).plus(f.amount));
  }
  const valued = new Set(valuations.map((v) => v.date as string));
  for (const date of byDate.keys()) if (!valued.has(date)) throw new ReturnError(`Flow on ${date} has no valuation that day.`);

  const returns: DatedReturn[] = [];
  for (let i = 1; i < valuations.length; i++) {
    const start = valuations[i - 1]!.value;
    const end = valuations[i]!.value;
    const flow = byDate.get(valuations[i]!.date) ?? toDecimal(0);
    if (start.isZero()) continue;
    if (start.isNegative()) throw new ReturnError(`Negative value on ${valuations[i - 1]!.date}.`);
    returns.push({ date: valuations[i]!.date, value: end.minus(flow).dividedBy(start).minus(1) });
  }
  return returns;
}

/**
 * Time-weighted return between the first and last valuation: the daily returns
 * (see `dailyReturns`) chain-linked. Removes the effect of when money was added,
 * so it measures the investments, not the timing of contributions.
 */
export function timeWeightedReturn(valuations: readonly Valuation[], flows: readonly ExternalFlow[]): Decimal {
  return dailyReturns(valuations, flows)
    .reduce((growth, r) => growth.times(r.value.plus(1)), toDecimal(1))
    .minus(1);
}

/**
 * The time-weighted return so far on each valuation day, as growth of 1: the
 * first day is 1 and the last is `timeWeightedReturn` + 1. Days with no return
 * yet (before the first purchase) stay level. For drawing the return as a line.
 */
export function growthSeries(valuations: readonly Valuation[], flows: readonly ExternalFlow[]): DatedReturn[] {
  const returns = new Map(dailyReturns(valuations, flows).map((r) => [r.date as string, r.value]));
  let growth = toDecimal(1);
  return valuations.map((v) => {
    const r = returns.get(v.date);
    if (r) growth = growth.times(r.plus(1));
    return { date: v.date, value: growth };
  });
}

/** Converts a return over `days` to a yearly rate: (1 + r)^(365 / days) - 1. */
export function annualise(periodReturn: Decimal, days: number): Decimal {
  if (days <= 0) throw new ReturnError("Days must be positive.");
  const base = periodReturn.plus(1);
  if (base.isNegative()) throw new ReturnError("A return below -100% cannot be annualised.");
  return base.pow(toDecimal(365).dividedBy(days)).minus(1);
}

export interface DatedCashFlow {
  readonly date: PlainDate;
  /** From the investor's side: money paid in is negative, money received (and the closing value) positive. */
  readonly amount: Decimal;
}

/**
 * Money-weighted return (XIRR): the yearly rate r at which
 * sum(amount / (1 + r)^(days since first flow / 365)) = 0.
 * Solved by bisection to 1e-12, which always converges once a sign change is
 * bracketed. Fails when every flow has the same sign, or when the yearly rate
 * would exceed 1,000,000x (typical of a gain annualised over a few days).
 */
export function xirr(flows: readonly DatedCashFlow[]): Decimal {
  if (flows.length < 2) throw new ReturnError("Need at least two cash flows.");
  const hasIn = flows.some((f) => f.amount.isNegative());
  const hasOut = flows.some((f) => f.amount.isPositive());
  if (!hasIn || !hasOut) throw new ReturnError("Cash flows need both money paid in and money received.");
  const start = flows.reduce((min, f) => (isBefore(f.date, min) ? f.date : min), flows[0]!.date);
  const terms = flows.map((f) => ({ amount: f.amount, years: toDecimal(daysBetween(start, f.date)).dividedBy(365) }));
  const npv = (rate: Decimal) => terms.reduce((sum, t) => sum.plus(t.amount.dividedBy(rate.plus(1).pow(t.years))), toDecimal(0));

  let low = toDecimal("-0.9999");
  let high = toDecimal(1);
  // Widen the upper bound until the sign changes (fast-growing investments).
  while (npv(low).isNegative() === npv(high).isNegative()) {
    high = high.times(2);
    if (high.greaterThan(1e6)) throw new ReturnError("No rate found for these cash flows.");
  }
  const tolerance = toDecimal("1e-12");
  for (let i = 0; i < 200 && high.minus(low).greaterThan(tolerance); i++) {
    const mid = low.plus(high).dividedBy(2);
    if (npv(mid).isNegative() === npv(low).isNegative()) low = mid;
    else high = mid;
  }
  return low.plus(high).dividedBy(2);
}
