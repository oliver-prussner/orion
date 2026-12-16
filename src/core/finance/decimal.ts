import { Decimal as DecimalJs } from "decimal.js";

/**
 * Orion's one decimal type for money, quantities, prices and rates (CLAUDE.md §5).
 *
 * Calculations keep 40 significant digits, far more than any portfolio needs, so
 * rounding only happens where code asks for it explicitly (for example
 * `roundMoney`). JavaScript `number` is never used for financial values.
 */
export const Decimal = DecimalJs.clone({
  precision: 40,
  rounding: DecimalJs.ROUND_HALF_UP,
  toExpNeg: -40,
  toExpPos: 40,
});
export type Decimal = DecimalJs;

/** Values accepted where a decimal is expected. */
export type DecimalInput = Decimal | string | number;

/** Rounding modes used by Orion, named in plain words. */
export const Rounding = {
  /** Nearest; exact halves go away from zero (2.345 → 2.35, -2.345 → -2.35). */
  halfUp: DecimalJs.ROUND_HALF_UP,
  /** Nearest; exact halves go to the even digit (2.345 → 2.34). "Banker's rounding". */
  halfEven: DecimalJs.ROUND_HALF_EVEN,
  /** Towards zero (truncate). */
  down: DecimalJs.ROUND_DOWN,
  /** Away from zero. */
  up: DecimalJs.ROUND_UP,
} as const;
export type Rounding = (typeof Rounding)[keyof typeof Rounding];

export class InvalidDecimalError extends Error {
  constructor(value: unknown, reason: string) {
    super(`Invalid decimal value ${JSON.stringify(String(value))}: ${reason}`);
    this.name = "InvalidDecimalError";
  }
}

// Plain decimal notation with an optional exponent. Rejects hex, binary,
// "Infinity", "NaN", empty strings and thousands separators.
const DECIMAL_STRING = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

/**
 * Converts input to an Orion decimal, failing loudly on anything ambiguous.
 *
 * - Strings must be plain decimal notation ("1234.56", "-0.5", "1e-4").
 * - Numbers must be safe integers. Fractional numbers are rejected because the
 *   binary value of e.g. 0.1 is not 0.1; pass a string instead.
 */
export function toDecimal(value: DecimalInput): Decimal {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      throw new InvalidDecimalError(
        value,
        "only safe integers may be passed as numbers; pass fractional values as strings",
      );
    }
    return new Decimal(value);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!DECIMAL_STRING.test(trimmed)) {
      throw new InvalidDecimalError(value, "not plain decimal notation");
    }
    return new Decimal(trimmed);
  }
  if (DecimalJs.isDecimal(value)) {
    if (!value.isFinite()) {
      throw new InvalidDecimalError(value, "not a finite number");
    }
    // Re-wrap so arithmetic uses Orion's precision even if the value came from
    // another decimal.js configuration.
    return new Decimal(value);
  }
  throw new InvalidDecimalError(value, "unsupported type");
}
