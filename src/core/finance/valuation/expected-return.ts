import { toDecimal, type Decimal, type DecimalInput } from "../decimal";
import { ValuationError } from "./errors";

/**
 * Risk and reward per idea (PRODUCT_SPEC §17, issue #192). Pure maths on the
 * bear, base and bull values of a valuation version; the probabilities and the
 * risk tier are ollie's judgement, never computed here.
 *
 * Expected return over a horizon of h years assumes:
 * - each scenario's value per share grows at that scenario's discount rate (the
 *   return the DCF itself requires, dividends included), so it is V x (1 + r)^h
 *   after h years; and
 * - the price reaches that value by the end of the horizon.
 * The expected wealth multiple is the probability-weighted value at h over
 * today's price; the annual return is its h-th root minus 1. The shorter the
 * horizon, the more the answer depends on the market closing the gap quickly,
 * which is the weakest assumption here.
 */
export interface ScenarioOutcome {
  readonly valuePerShare: DecimalInput;
  readonly discountRate: DecimalInput;
  readonly probability: DecimalInput;
}

export interface HorizonReturn {
  readonly years: number;
  /** Probability-weighted value per share at the end of the horizon. */
  readonly expectedValue: Decimal;
  /** Expected annual return from today's price, as a fraction. */
  readonly annualReturn: Decimal;
}

export const EXPECTED_RETURN_HORIZONS = [1, 3, 5] as const;

export function expectedReturns(outcomes: readonly ScenarioOutcome[], price: DecimalInput, horizons: readonly number[] = EXPECTED_RETURN_HORIZONS): HorizonReturn[] {
  const p = toDecimal(price);
  if (!p.greaterThan(0)) throw new ValuationError("Price must be above zero.");
  if (outcomes.length === 0) throw new ValuationError("Add at least one scenario.");
  const probabilities = outcomes.map((o) => toDecimal(o.probability));
  if (probabilities.some((q) => q.isNegative())) throw new ValuationError("Scenario probabilities cannot be negative.");
  if (!probabilities.reduce((s, q) => s.plus(q), toDecimal(0)).equals(1)) throw new ValuationError("Scenario probabilities must add up to 100%.");
  for (const o of outcomes) {
    if (toDecimal(o.valuePerShare).isNegative()) throw new ValuationError("A scenario value per share below zero cannot be held as a share price.");
    if (!toDecimal(o.discountRate).greaterThan(-1)) throw new ValuationError("Discount rates must be above -100%.");
  }
  return horizons.map((years) => {
    if (!Number.isInteger(years) || years < 1 || years > 30) throw new ValuationError("Horizons are whole years from 1 to 30.");
    const expectedValue = outcomes.reduce(
      (sum, o, i) => sum.plus(toDecimal(o.valuePerShare).times(toDecimal(1).plus(toDecimal(o.discountRate)).pow(years)).times(probabilities[i]!)),
      toDecimal(0),
    );
    const multiple = expectedValue.dividedBy(p);
    const annualReturn = multiple.isZero() ? toDecimal(-1) : multiple.pow(toDecimal(1).dividedBy(years)).minus(1);
    return { years, expectedValue, annualReturn };
  });
}

export interface DownsideToUpside {
  /** Fall from the price to the bear value, as a fraction of the price; zero when the bear value is above the price. */
  readonly downside: Decimal;
  /** Rise from the price to the bull value, as a fraction of the price; zero when the bull value is below the price. */
  readonly upside: Decimal;
  /** downside / upside; null when there is no upside. Below 1 means more to gain than to lose. */
  readonly ratio: Decimal | null;
}

export function downsideToUpside(bearValue: DecimalInput, bullValue: DecimalInput, price: DecimalInput): DownsideToUpside {
  const p = toDecimal(price);
  if (!p.greaterThan(0)) throw new ValuationError("Price must be above zero.");
  const bear = toDecimal(bearValue);
  const bull = toDecimal(bullValue);
  const downside = bear.lessThan(p) ? p.minus(bear).dividedBy(p) : toDecimal(0);
  const upside = bull.greaterThan(p) ? bull.minus(p).dividedBy(p) : toDecimal(0);
  return { downside, upside, ratio: upside.isZero() ? null : downside.dividedBy(upside) };
}
