import { toDecimal, type Decimal } from "./decimal";

/**
 * Where a price sits between a valuation's bad, middle and good cases, for the
 * price scale drawn on a company's screen and on the watchlist.
 */

/** Within this share of the most likely value counts as fairly priced. */
export const FAIR_BAND = toDecimal("0.1");

export type PriceStanding = "below_bad" | "cheap" | "fair" | "dear" | "above_good";

export interface PriceCases {
  readonly low: Decimal;
  readonly base: Decimal;
  readonly high: Decimal;
}

export function priceStanding(price: Decimal, { low, base, high }: PriceCases): PriceStanding {
  if (price.lessThan(low)) return "below_bad";
  if (price.greaterThan(high)) return "above_good";
  if (price.lessThan(base.times(toDecimal(1).minus(FAIR_BAND)))) return "cheap";
  if (price.greaterThan(base.times(toDecimal(1).plus(FAIR_BAND)))) return "dear";
  return "fair";
}

/** Positions along the scale, 0 to 100. */
export interface PriceScale {
  readonly low: number;
  readonly high: number;
  readonly base: number;
  readonly price: number;
  readonly buyBelow: number | null;
}

/** The scale runs a little past the outermost figure on each side. Null when every figure is the same. */
export function priceScale(price: Decimal, { low, base, high }: PriceCases, buyBelow: Decimal | null): PriceScale | null {
  const all = [low, base, high, price, ...(buyBelow ? [buyBelow] : [])];
  const min = all.reduce((a, b) => (b.lessThan(a) ? b : a));
  const max = all.reduce((a, b) => (b.greaterThan(a) ? b : a));
  const span = max.minus(min);
  if (span.isZero()) return null;
  // 5% of room at each end. Positions only: no money is calculated here.
  const at = (v: Decimal) => Number(v.minus(min).dividedBy(span).times(90).plus(5).toFixed(1));
  return { low: at(low), high: at(high), base: at(base), price: at(price), buyBelow: buyBelow && at(buyBelow) };
}
