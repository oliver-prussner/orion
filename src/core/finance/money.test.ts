import { describe, expect, it } from "vitest";
import { UnknownCurrencyError, minorUnits } from "./currency";
import { Rounding } from "./decimal";
import {
  CurrencyMismatchError,
  DivisionByZeroError,
  abs,
  add,
  compare,
  divide,
  equals,
  formatMoney,
  fromStored,
  isNegative,
  isPositive,
  isZero,
  money,
  multiply,
  negate,
  ratio,
  roundMoney,
  subtract,
  sum,
  toStored,
  zero,
} from "./money";

const aud = (v: string) => money(v, "AUD");

describe("money", () => {
  it("validates the currency", () => {
    expect(() => money("1", "XYZ")).toThrow(UnknownCurrencyError);
    expect(() => money("1", "aud")).toThrow(UnknownCurrencyError);
    expect(minorUnits("AUD")).toBe(2);
    expect(minorUnits("JPY")).toBe(0);
  });

  it("is immutable", () => {
    const m = aud("1");
    expect(Object.isFrozen(m)).toBe(true);
  });

  it("adds and subtracts exactly", () => {
    expect(formatMoney(add(aud("0.10"), aud("0.20")))).toBe("AUD 0.30");
    expect(formatMoney(subtract(aud("100"), aud("100.01")))).toBe("AUD -0.01");
  });

  it("refuses to mix currencies", () => {
    expect(() => add(aud("1"), money("1", "USD"))).toThrow(CurrencyMismatchError);
    expect(() => compare(aud("1"), money("1", "USD"))).toThrow(CurrencyMismatchError);
    expect(() => sum("AUD", [aud("1"), money("1", "USD")])).toThrow(CurrencyMismatchError);
  });

  it("sums a list, and an empty list is zero in the given currency", () => {
    expect(formatMoney(sum("AUD", [aud("19.95"), aud("3950.00"), aud("0.05")]))).toBe("AUD 3970.00");
    expect(formatMoney(sum("USD", []))).toBe("USD 0.00");
  });

  // Golden case: a made-up ASX buy of 10,000 units at $0.395 with $19.95 brokerage
  // (GST inclusive). Consideration 10,000 x 0.395 = 3,950.00; total 3,969.95;
  // GST in brokerage = 19.95 / 11 = 1.8136... which rounds to 1.81.
  it("computes a contract-note style buy", () => {
    const consideration = multiply(aud("0.395"), 10000);
    const brokerage = aud("19.95");
    expect(formatMoney(consideration)).toBe("AUD 3950.00");
    expect(formatMoney(roundMoney(consideration))).toBe("AUD 3950.00");
    expect(formatMoney(add(consideration, brokerage))).toBe("AUD 3969.95");
    expect(formatMoney(roundMoney(divide(brokerage, 11)))).toBe("AUD 1.81");
  });

  // Golden case: average cost of two parcels, 1,000 @ $2.00 and 500 @ $2.30,
  // = (2,000 + 1,150) / 1,500 = 2.10 per unit.
  it("computes an average unit cost", () => {
    const total = add(multiply(aud("2.00"), 1000), multiply(aud("2.30"), 500));
    expect(formatMoney(divide(total, 1500))).toBe("AUD 2.10");
  });

  it("keeps full precision until rounded", () => {
    const third = divide(aud("100"), 3);
    expect(third.amount.toFixed()).toBe("33.33333333333333333333333333333333333333");
    expect(formatMoney(roundMoney(third))).toBe("AUD 33.33");
  });

  it("rounds half up by default, half even on request, and to the currency's minor units", () => {
    expect(formatMoney(roundMoney(aud("2.345")))).toBe("AUD 2.35");
    expect(formatMoney(roundMoney(aud("-2.345")))).toBe("AUD -2.35");
    expect(formatMoney(roundMoney(aud("2.345"), { rounding: Rounding.halfEven }))).toBe("AUD 2.34");
    expect(formatMoney(roundMoney(money("1234.5", "JPY")))).toBe("JPY 1235");
    expect(roundMoney(aud("1.23456"), { places: 4 }).amount.toFixed()).toBe("1.2346");
  });

  it("divides and refuses division by zero", () => {
    expect(() => divide(aud("1"), 0)).toThrow(DivisionByZeroError);
    expect(() => ratio(aud("1"), aud("0"))).toThrow(DivisionByZeroError);
  });

  // Golden case: a $2,500 holding in a $10,000 portfolio is a 25% weight.
  it("computes a ratio between amounts", () => {
    expect(ratio(aud("2500"), aud("10000")).toFixed()).toBe("0.25");
  });

  it("negates, takes absolute values and tests sign", () => {
    expect(formatMoney(negate(aud("5")))).toBe("AUD -5.00");
    expect(formatMoney(abs(aud("-5")))).toBe("AUD 5.00");
    expect(isZero(zero("AUD"))).toBe(true);
    expect(isZero(aud("-0"))).toBe(true);
    expect(isNegative(aud("-0"))).toBe(false);
    expect(isNegative(aud("-0.01"))).toBe(true);
    expect(isPositive(aud("0.01"))).toBe(true);
    expect(isPositive(zero("AUD"))).toBe(false);
  });

  it("compares and tests equality numerically", () => {
    expect(compare(aud("1.50"), aud("1.5"))).toBe(0);
    expect(compare(aud("1"), aud("2"))).toBe(-1);
    expect(compare(aud("2"), aud("1"))).toBe(1);
    expect(equals(aud("1.50"), aud("1.5"))).toBe(true);
    expect(equals(aud("1"), money("1", "USD"))).toBe(false);
  });

  it("round-trips through the storage shape without losing precision", () => {
    const m = divide(aud("1"), 3);
    const stored = toStored(m);
    expect(stored).toEqual({ amount: "0.3333333333333333333333333333333333333333", currency: "AUD" });
    expect(equals(fromStored(stored), m)).toBe(true);
    expect(() => fromStored({ amount: "1,000", currency: "AUD" })).toThrow();
    expect(() => fromStored({ amount: "1", currency: "BTC" })).toThrow(UnknownCurrencyError);
  });
});
