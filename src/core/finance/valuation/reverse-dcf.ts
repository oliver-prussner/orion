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
 * The range is walked in steps of 5 points and the step that crosses the price is
 * solved by bisection to 1e-10. The value per share normally rises with both, so
 * the answer is unique. For a business with thin margins it rises with growth,
 * then falls away at growth nobody expects, because working capital and plant
 * cost more than the extra profit. The answer is then the lowest growth at which
 * the value climbs to the price, the least the price needs (D-140), and
 * `monotonic` says it may not be the only one.
 */
export type ReverseDcfAssumption = "revenue_growth" | "ebit_margin";

export const REVERSE_DCF_RANGES: Record<ReverseDcfAssumption, { readonly low: string; readonly high: string }> = {
  revenue_growth: { low: "-0.5", high: "1" },
  ebit_margin: { low: "-0.5", high: "1" },
};

/** Steps of 5 points across the range. */
const STEPS = 30;

export interface ReverseDcfResult {
  readonly assumption: ReverseDcfAssumption;
  /** The value of the assumption at which the DCF value per share equals the price. */
  readonly implied: Decimal;
  /** The value ollie entered, averaged over the forecast years. */
  readonly entered: Decimal;
  /** implied - entered: positive means the price needs more than ollie's forecast. */
  readonly gap: Decimal;
  /** False when the value per share did not rise steadily across the range (checked every 5 points). */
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
  const name = assumption === "revenue_growth" ? "revenue growth" : "EBIT margin";
  const points = Array.from({ length: STEPS + 1 }, (_, i) => low.plus(high.minus(low).times(i).dividedBy(STEPS)));
  const diffs = points.map((x) => valueAt(x).minus(p));

  // The first step on which the value climbs to the price.
  const at = diffs.findIndex((d, i) => (d.isZero() && (i === 0 || diffs[i - 1]!.isNegative())) || (i > 0 && diffs[i - 1]!.isNegative() && d.greaterThan(0)));
  if (at < 0) throw outOfReach();
  if (diffs[at]!.isZero()) return result(points[at]!);
  low = points[at - 1]!;
  high = points[at]!;
  const tolerance = toDecimal("1e-10");
  while (high.minus(low).greaterThan(tolerance)) {
    const mid = low.plus(high).dividedBy(2);
    if (valueAt(mid).lessThan(p)) low = mid;
    else high = mid;
  }
  return result(low.plus(high).dividedBy(2));

  function result(implied: Decimal): ReverseDcfResult {
    return { assumption, implied, entered, gap: implied.minus(entered), monotonic: isMonotonic() };
  }

  /**
   * The value never climbs to the price. Either it stays under the price
   * throughout, or it starts above it: then the price asks for less than the
   * lowest value tried, up to where the value falls away, if it does.
   */
  function outOfReach(): ValuationError {
    const falls = diffs.findIndex((d) => !d.greaterThan(0));
    const text = (top: Decimal) => `No ${name} between ${pct(points[0]!)} and ${pct(top)} gives this price with your other assumptions.`;
    if (falls === 0) return new ValuationError(text(points[STEPS]!), "above");
    if (falls < 0) return new ValuationError(text(points[STEPS]!), "below");
    const lastAbove = points[falls - 1]!;
    // Only an answer about ollie's forecast when that forecast sits where the value is above the price.
    return new ValuationError(text(lastAbove), entered.lessThanOrEqualTo(lastAbove) ? "below" : null);
  }

  function isMonotonic(): boolean {
    return points.every((x, i) => i === 0 || !valueAt(x).lessThan(valueAt(points[i - 1]!)));
  }
}

const pct = (fraction: Decimal) => `${fraction.times(100).toString()}%`;
