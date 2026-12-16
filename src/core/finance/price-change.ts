import { toDecimal, type Decimal, type DecimalInput } from "./decimal";

export class PriceChangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PriceChangeError";
  }
}

export interface PriceChange {
  /** to - from, in the price's own currency. */
  absolute: Decimal;
  /** (to - from) / from as a fraction (0.1 = +10%), unrounded. */
  fraction: Decimal;
}

/**
 * Simple price change between two closes of the same security in the same
 * currency. No dividends, so this is a price move, not a total return.
 */
export function priceChange(from: DecimalInput, to: DecimalInput): PriceChange {
  const start = toDecimal(from);
  const end = toDecimal(to);
  if (start.isNegative() || end.isNegative()) throw new PriceChangeError("Prices cannot be negative");
  if (start.isZero()) throw new PriceChangeError("Cannot measure a change from a price of zero");
  const absolute = end.minus(start);
  return { absolute, fraction: absolute.dividedBy(start) };
}
