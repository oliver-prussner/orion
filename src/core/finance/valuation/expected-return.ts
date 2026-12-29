import { Decimal, toDecimal, type DecimalInput } from "../decimal";
import { ValuationError } from "./errors";

/**
 * Risk and reward per idea (PRODUCT_SPEC §17, issue #192). Pure maths on the
 * bear, base and bull values of a valuation version; the probabilities and the
 * risk tier are ollie's judgement, never computed here.
 *
 * These are "return if the price reaches value by year N" figures, not the
 * return to expect. Over a horizon of h years they assume:
 * - each scenario's value per share grows at its `growthRate` while waiting:
 *   the scenario's discount rate for base and bull (a fairly priced share earns
 *   its required return), and zero for bear (method 2, D-034: a bear outcome is
 *   not assumed to keep earning the required return); and
 * - the price reaches that value by the end of the horizon.
 * - a value per share below zero is a share worth nothing (D-100).
 * The expected wealth multiple is the probability-weighted value at h over
 * today's price; the annual return is its h-th root minus 1. The shorter the
 * horizon, the more the answer depends on the market closing the gap quickly,
 * which is the weakest assumption here, so the headline on screen is the
 * implied return of the base forecast instead (`impliedDiscountRate`).
 */
export const EXPECTED_RETURN_METHOD_VERSION = 2;

export interface ScenarioOutcome {
  readonly valuePerShare: DecimalInput;
  /** Yearly growth of the scenario's value while waiting (see above). */
  readonly growthRate: DecimalInput;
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

/** Shareholders can lose no more than they paid, so a value below zero is a share worth nothing (D-100). */
export function worthToHolder(valuePerShare: DecimalInput): Decimal {
  return Decimal.max(toDecimal(valuePerShare), 0);
}

export function expectedReturns(outcomes: readonly ScenarioOutcome[], price: DecimalInput, horizons: readonly number[] = EXPECTED_RETURN_HORIZONS): HorizonReturn[] {
  const p = toDecimal(price);
  if (!p.greaterThan(0)) throw new ValuationError("Price must be above zero.");
  if (outcomes.length === 0) throw new ValuationError("Add at least one scenario.");
  const probabilities = outcomes.map((o) => toDecimal(o.probability));
  if (probabilities.some((q) => q.isNegative())) throw new ValuationError("Scenario probabilities cannot be negative.");
  if (!probabilities.reduce((s, q) => s.plus(q), toDecimal(0)).equals(1)) throw new ValuationError("Scenario probabilities must add up to 100%.");
  for (const o of outcomes) {
    if (!toDecimal(o.growthRate).greaterThan(-1)) throw new ValuationError("Growth rates must be above -100%.");
  }
  return horizons.map((years) => {
    if (!Number.isInteger(years) || years < 1 || years > 30) throw new ValuationError("Horizons are whole years from 1 to 30.");
    const expectedValue = outcomes.reduce(
      (sum, o, i) => sum.plus(worthToHolder(o.valuePerShare).times(toDecimal(1).plus(toDecimal(o.growthRate)).pow(years)).times(probabilities[i]!)),
      toDecimal(0),
    );
    const multiple = expectedValue.dividedBy(p);
    const annualReturn = multiple.isZero() ? toDecimal(-1) : multiple.pow(toDecimal(1).dividedBy(years)).minus(1);
    return { years, expectedValue, annualReturn };
  });
}

export interface DownsideToUpside {
  /** Fall from the price to the bear value, as a fraction of the price; zero when the bear value is above the price, and never more than all of it. */
  readonly downside: Decimal;
  /** Rise from the price to the bull value, as a fraction of the price; zero when the bull value is below the price. */
  readonly upside: Decimal;
  /** downside / upside; null when there is no upside. Below 1 means more to gain than to lose. */
  readonly ratio: Decimal | null;
}

export function downsideToUpside(bearValue: DecimalInput, bullValue: DecimalInput, price: DecimalInput): DownsideToUpside {
  const p = toDecimal(price);
  if (!p.greaterThan(0)) throw new ValuationError("Price must be above zero.");
  const bear = worthToHolder(bearValue);
  const bull = toDecimal(bullValue);
  const downside = bear.lessThan(p) ? p.minus(bear).dividedBy(p) : toDecimal(0);
  const upside = bull.greaterThan(p) ? bull.minus(p).dividedBy(p) : toDecimal(0);
  return { downside, upside, ratio: upside.isZero() ? null : downside.dividedBy(upside) };
}

/** Growth while waiting for each scenario under method 2: bear stays flat, base and bull grow at their discount rate. */
export function scenarioGrowthRate(scenario: "bear" | "base" | "bull", discountRate: DecimalInput): Decimal {
  return scenario === "bear" ? toDecimal(0) : toDecimal(discountRate);
}

/** Margin above the required return that a buy-below price must offer (intelligence design, Phase 1). */
export const BUY_BELOW_MARGIN = toDecimal("0.03");
export const BUY_BELOW_HORIZON_YEARS = 3;

export interface BuyBelowPrice {
  /** Expected yearly return the price delivers: required return + margin. */
  readonly targetReturn: Decimal;
  readonly years: number;
  /** Highest price at which the probability-weighted expected return still meets the target. */
  readonly price: Decimal;
}

/**
 * The buy-below price: the highest price at which the probability-weighted
 * expected yearly return over `years` equals the required return plus a
 * margin. With expectedReturns' method, (expected value at h / price) =
 * (1 + target)^h, so price = expected value at h / (1 + target)^h. At or below
 * it the idea meets the bar; above it, waiting is better. Takes the
 * probability-weighted value at the horizon, as expectedReturns gives it.
 */
export function buyBelowPrice(
  expectedValueAtHorizon: DecimalInput,
  requiredReturn: DecimalInput,
  margin: DecimalInput = BUY_BELOW_MARGIN,
  years: number = BUY_BELOW_HORIZON_YEARS,
): BuyBelowPrice {
  const value = toDecimal(expectedValueAtHorizon);
  if (value.isNegative()) throw new ValuationError("The expected value cannot be below zero.");
  if (!Number.isInteger(years) || years < 1 || years > 30) throw new ValuationError("Horizons are whole years from 1 to 30.");
  const target = toDecimal(requiredReturn).plus(toDecimal(margin));
  if (!target.greaterThan(-1)) throw new ValuationError("The target return must be above -100%.");
  return { targetReturn: target, years, price: value.dividedBy(toDecimal(1).plus(target).pow(years)) };
}
