import { toDecimal, type Decimal, type DecimalInput } from "../decimal";
import { discountedCashFlow, type DcfInputs } from "./dcf";
import { ValuationError } from "./errors";

/**
 * Price against value (PRODUCT_SPEC §5 Conclusions). Deterministic numbers only;
 * the words around them (reasons, limitations) come from ollie or labelled
 * Orion assumptions, never from this function.
 */
export interface PriceAssessment {
  /** (value - price) / value. Negative when the price is above the value. */
  readonly marginOfSafety: Decimal;
  /** value / price - 1. */
  readonly upside: Decimal;
  /** Highest price that still leaves the required margin of safety: value x (1 - required). */
  readonly entryPrice: Decimal;
  /** Where the price sits: at or below the entry price, between it and the value, or above the value. */
  readonly position: "at_or_below_entry_price" | "between_entry_price_and_value" | "above_value";
}

export function assessPrice(valuePerShare: DecimalInput, price: DecimalInput, requiredMarginOfSafety: DecimalInput): PriceAssessment {
  const value = toDecimal(valuePerShare);
  const p = toDecimal(price);
  const required = toDecimal(requiredMarginOfSafety);
  if (!value.greaterThan(0)) throw new ValuationError("A margin of safety needs a value per share above zero.");
  if (!p.greaterThan(0)) throw new ValuationError("Price must be above zero.");
  if (required.isNegative() || required.greaterThanOrEqualTo(1)) throw new ValuationError("Required margin of safety must be at least 0% and below 100%.");
  const entryPrice = value.times(toDecimal(1).minus(required));
  return {
    marginOfSafety: value.minus(p).dividedBy(value),
    upside: value.dividedBy(p).minus(1),
    entryPrice,
    position: p.lessThanOrEqualTo(entryPrice) ? "at_or_below_entry_price" : p.lessThanOrEqualTo(value) ? "between_entry_price_and_value" : "above_value",
  };
}

/**
 * The discount rate at which the DCF value per share equals `price`: the yearly
 * return the price offers if the forecast comes true (the "expected return").
 * Solved by bisection to 1e-10 between just above the terminal growth rate (or
 * zero) and 100%. Fails when no rate in that range matches, for example when
 * the forecast's cash flows are negative.
 */
export function impliedDiscountRate(inputs: DcfInputs, price: DecimalInput): Decimal {
  const p = toDecimal(price);
  if (!p.greaterThan(0)) throw new ValuationError("Price must be above zero.");
  const floor = inputs.terminal.method === "perpetuity_growth" ? maxOf(toDecimal(inputs.terminal.growthRate), toDecimal(0)) : toDecimal(0);
  const valueAt = (rate: Decimal) => discountedCashFlow({ ...inputs, discountRate: rate }).valuePerShare.minus(p);

  let low = floor.plus("0.000001");
  let high = toDecimal(1);
  const lowSign = valueAt(low).isNegative();
  if (lowSign === valueAt(high).isNegative()) {
    throw new ValuationError("No discount rate between the terminal growth rate and 100% gives this price.");
  }
  const tolerance = toDecimal("1e-10");
  for (let i = 0; i < 200 && high.minus(low).greaterThan(tolerance); i++) {
    const mid = low.plus(high).dividedBy(2);
    if (valueAt(mid).isNegative() === lowSign) low = mid;
    else high = mid;
  }
  return low.plus(high).dividedBy(2);
}

function maxOf(a: Decimal, b: Decimal): Decimal {
  return a.greaterThan(b) ? a : b;
}
