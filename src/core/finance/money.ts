import { currency as toCurrency, minorUnits, type CurrencyCode } from "./currency";
import { Decimal, Rounding, toDecimal, type DecimalInput } from "./decimal";

/**
 * An amount of money in one currency. Immutable. Arithmetic keeps full precision;
 * call `roundMoney` when a value must be expressed in the currency's minor units.
 */
export interface Money {
  readonly amount: Decimal;
  readonly currency: CurrencyCode;
}

/** Shape used to store money (Postgres `numeric` as a string plus a currency column). */
export interface StoredMoney {
  readonly amount: string;
  readonly currency: string;
}

export class CurrencyMismatchError extends Error {
  constructor(operation: string, a: CurrencyCode, b: CurrencyCode) {
    super(`Cannot ${operation} ${a} and ${b}; convert one of them first`);
    this.name = "CurrencyMismatchError";
  }
}

export class DivisionByZeroError extends Error {
  constructor() {
    super("Cannot divide money by zero");
    this.name = "DivisionByZeroError";
  }
}

export function money(amount: DecimalInput, currencyCode: CurrencyCode | string): Money {
  return Object.freeze({ amount: toDecimal(amount), currency: toCurrency(currencyCode) });
}

export function zero(currencyCode: CurrencyCode | string): Money {
  return money(0, currencyCode);
}

function assertSameCurrency(operation: string, a: Money, b: Money): void {
  if (a.currency !== b.currency) throw new CurrencyMismatchError(operation, a.currency, b.currency);
}

export function add(a: Money, b: Money): Money {
  assertSameCurrency("add", a, b);
  return money(a.amount.plus(b.amount), a.currency);
}

export function subtract(a: Money, b: Money): Money {
  assertSameCurrency("subtract", a, b);
  return money(a.amount.minus(b.amount), a.currency);
}

/**
 * Sums amounts that must all be in `currencyCode`. The currency is required so an
 * empty list still has a well-defined result (zero in that currency).
 */
export function sum(currencyCode: CurrencyCode | string, items: readonly Money[]): Money {
  return items.reduce((total, item) => add(total, item), zero(currencyCode));
}

/** Multiplies by a plain number such as a quantity or a rate (not by another Money). */
export function multiply(m: Money, factor: DecimalInput): Money {
  return money(m.amount.times(toDecimal(factor)), m.currency);
}

/** Divides by a plain number such as a quantity. Throws on zero. */
export function divide(m: Money, divisor: DecimalInput): Money {
  const d = toDecimal(divisor);
  if (d.isZero()) throw new DivisionByZeroError();
  return money(m.amount.dividedBy(d), m.currency);
}

/** Ratio of two amounts in the same currency (e.g. a holding's weight). */
export function ratio(numerator: Money, denominator: Money): Decimal {
  assertSameCurrency("divide", numerator, denominator);
  if (denominator.amount.isZero()) throw new DivisionByZeroError();
  return numerator.amount.dividedBy(denominator.amount);
}

export function negate(m: Money): Money {
  return money(m.amount.negated(), m.currency);
}

export function abs(m: Money): Money {
  return money(m.amount.abs(), m.currency);
}

export function isZero(m: Money): boolean {
  return m.amount.isZero();
}

export function isNegative(m: Money): boolean {
  return m.amount.isNegative() && !m.amount.isZero();
}

export function isPositive(m: Money): boolean {
  return m.amount.isPositive() && !m.amount.isZero();
}

/** -1, 0 or 1. Throws if currencies differ. */
export function compare(a: Money, b: Money): -1 | 0 | 1 {
  assertSameCurrency("compare", a, b);
  return a.amount.comparedTo(b.amount) as -1 | 0 | 1;
}

/** Same currency and numerically equal (1.5 equals 1.50). */
export function equals(a: Money, b: Money): boolean {
  return a.currency === b.currency && a.amount.equals(b.amount);
}

export interface RoundOptions {
  /** Decimal places; defaults to the currency's minor units (AUD 2, JPY 0). */
  places?: number;
  /** Defaults to half-up, the convention on Australian contract notes and statements. */
  rounding?: Rounding;
}

export function roundMoney(m: Money, options: RoundOptions = {}): Money {
  const places = options.places ?? minorUnits(m.currency);
  const rounding = options.rounding ?? Rounding.halfUp;
  return money(m.amount.toDecimalPlaces(places, rounding), m.currency);
}

/** Converts to the storage shape. The amount string keeps full precision. */
export function toStored(m: Money): StoredMoney {
  return { amount: m.amount.toFixed(), currency: m.currency };
}

/** Reads the storage shape, validating both fields. */
export function fromStored(stored: StoredMoney): Money {
  return money(stored.amount, stored.currency);
}

/** Plain text such as "AUD 1234.50", padded to the currency's minor units. For logs and tests, not UI. */
export function formatMoney(m: Money): string {
  const places = Math.max(minorUnits(m.currency), m.amount.decimalPlaces());
  return `${m.currency} ${m.amount.toFixed(places)}`;
}
