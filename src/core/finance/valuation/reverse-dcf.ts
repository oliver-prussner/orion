import { toDecimal, type Decimal, type DecimalInput } from "../decimal";
import { discountedCashFlow, type DcfInputs } from "./dcf";
import { ValuationError } from "./errors";

/**
 * Reverse DCF (revised roadmap Stage C, decision quality): instead of asking
 * what a company is worth on ollie's forecast, ask what the market price
 * already assumes. One assumption is solved for while every other input of the
 * DCF stays as entered:
 *
 * - `revenue_growth`: the same yearly revenue growth in every forecast year;
 * - `ebit_margin`: the same EBIT margin in every forecast year.
 *
 * Solved by bisection to 1e-10 within the search range. The value per share
 * normally rises with both, so the answer is unique; when it does not (for
 * example when extra working capital costs more than the extra profit), the
 * search still returns a solution and `monotonic` says the answer may not be
 * the only one.
 */
export type ReverseDcfAssumption = "revenue_growth" | "ebit_margin";

export const REVERSE_DCF_RANGES: Record<ReverseDcfAssumption, { readonly low: string; readonly high: string }> = {
  revenue_growth: { low: "-0.5", high: "1" },
  ebit_margin: { low: "-0.5", high: "1" },
};

export interface ReverseDcfResult {
  readonly assumption: ReverseDcfAssumption;
  /** The value of the assumption at which the DCF value per share equals the price. */
  readonly implied: Decimal;
  /** The value ollie entered, averaged over the forecast years. */
  readonly entered: Decimal;
  /** implied - entered: positive means the price needs more than ollie's forecast. */
  readonly gap: Decimal;
  /** False when the value per share did not rise steadily across the range (checked at 20 points). */
  readonly monotonic: boolean;
}

function withAssumption(inputs: DcfInputs, assumption: ReverseDcfAssumption, value: Decimal): DcfInputs {
  const field = assumption === "revenue_growth" ? "revenueGrowth" : "ebitMargin";
  return { ...inputs, years: inputs.years.map((y) => ({ ...y, [field]: value })) };
}

export function reverseDcf(inputs: DcfInputs, price: DecimalInput, assumption: ReverseDcfAssumption): ReverseDcfResult {
  return reverseDcfSolver(inputs, assumption)(price);
}

/**
 * The same answer for many prices of one company. What the company is worth at
 * a given assumption does not depend on the price, so each value worked out for
 * one price is kept for the next.
 */
export function reverseDcfSolver(inputs: DcfInputs, assumption: ReverseDcfAssumption): (price: DecimalInput) => ReverseDcfResult {
  const values = new Map<string, Decimal>();
  const valueAt = (x: Decimal) => {
    const key = x.toString();
    let value = values.get(key);
    if (!value) values.set(key, (value = discountedCashFlow(withAssumption(inputs, assumption, x)).valuePerShare));
    return value;
  };
  return (price) => solveFor(inputs, price, assumption, valueAt);
}

function solveFor(inputs: DcfInputs, price: DecimalInput, assumption: ReverseDcfAssumption, valueAt: (x: Decimal) => Decimal): ReverseDcfResult {
  const p = toDecimal(price);
  if (!p.greaterThan(0)) throw new ValuationError("Price must be above zero.");
  if (inputs.years.length === 0) throw new ValuationError("Add at least one forecast year.");
  const field = assumption === "revenue_growth" ? "revenueGrowth" : "ebitMargin";
  const entered = inputs.years.reduce((s, y) => s.plus(toDecimal(y[field])), toDecimal(0)).dividedBy(inputs.years.length);

  const range = REVERSE_DCF_RANGES[assumption];
  let low = toDecimal(range.low);
  let high = toDecimal(range.high);
  const lowDiff = valueAt(low).minus(p);
  const highDiff = valueAt(high).minus(p);
  const name = assumption === "revenue_growth" ? "revenue growth" : "EBIT margin";
  if (lowDiff.isZero()) return result(low);
  if (highDiff.isZero()) return result(high);
  if (lowDiff.isNegative() === highDiff.isNegative()) {
    throw new ValuationError(`No ${name} between ${pct(range.low)} and ${pct(range.high)} gives this price with your other assumptions.`, priceBeyond(lowDiff.isNegative()));
  }
  const lowSign = lowDiff.isNegative();
  const tolerance = toDecimal("1e-10");
  for (let i = 0; i < 200 && high.minus(low).greaterThan(tolerance); i++) {
    const mid = low.plus(high).dividedBy(2);
    if (valueAt(mid).minus(p).isNegative() === lowSign) low = mid;
    else high = mid;
  }
  return result(low.plus(high).dividedBy(2));

  function result(implied: Decimal): ReverseDcfResult {
    return { assumption, implied, entered, gap: implied.minus(entered), monotonic: isMonotonic() };
  }

  /** Both ends miss the price on the same side; it is out of reach only when every point between them does too. */
  function priceBeyond(above: boolean): "above" | "below" | null {
    const start = toDecimal(range.low);
    const step = toDecimal(range.high).minus(start).dividedBy(20);
    for (let i = 1; i < 20; i++) if (valueAt(start.plus(step.times(i))).minus(p).isNegative() !== above) return null;
    return above ? "above" : "below";
  }

  function isMonotonic(): boolean {
    const a = toDecimal(range.low);
    const step = toDecimal(range.high).minus(a).dividedBy(20);
    let previous = valueAt(a);
    for (let i = 1; i <= 20; i++) {
      const v = valueAt(a.plus(step.times(i)));
      if (v.lessThan(previous)) return false;
      previous = v;
    }
    return true;
  }
}

const pct = (fraction: string) => `${toDecimal(fraction).times(100).toString()}%`;
