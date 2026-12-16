import { describe, expect, it } from "vitest";
import { Decimal as DecimalJs } from "decimal.js";
import { InvalidDecimalError, Rounding, toDecimal } from "./decimal";

describe("toDecimal", () => {
  it("adds 0.1 and 0.2 exactly (binary floating point gives 0.30000000000000004)", () => {
    expect(toDecimal("0.1").plus(toDecimal("0.2")).toFixed()).toBe("0.3");
  });

  it("accepts plain decimal strings, with surrounding spaces and exponents", () => {
    expect(toDecimal(" 1234.5600 ").toFixed()).toBe("1234.56");
    expect(toDecimal("-0.5").toFixed()).toBe("-0.5");
    expect(toDecimal("1e-4").toFixed()).toBe("0.0001");
    expect(toDecimal(".25").toFixed()).toBe("0.25");
  });

  it("accepts safe integers as numbers", () => {
    expect(toDecimal(10000).toFixed()).toBe("10000");
  });

  it.each([["0.1"], ["1.5"]])("rejects fractional number %s (pass a string instead)", (v) => {
    expect(() => toDecimal(Number(v))).toThrow(InvalidDecimalError);
  });

  it.each(["", "abc", "1,234.56", "0x1F", "Infinity", "NaN", "1.2.3", "$5"])("rejects %j", (v) => {
    expect(() => toDecimal(v)).toThrow(InvalidDecimalError);
  });

  it("rejects non-finite numbers and decimals", () => {
    expect(() => toDecimal(Number.POSITIVE_INFINITY)).toThrow(InvalidDecimalError);
    expect(() => toDecimal(new DecimalJs(NaN))).toThrow(InvalidDecimalError);
  });

  it("keeps 40 significant digits, so 1/3 * 3 is within 1e-39 of 1", () => {
    const third = toDecimal(1).dividedBy(3);
    expect(third.toFixed()).toBe("0.3333333333333333333333333333333333333333");
    expect(toDecimal(1).minus(third.times(3)).abs().lte("1e-39")).toBe(true);
  });

  it("re-wraps decimals from another decimal.js configuration at Orion precision", () => {
    const low = DecimalJs.clone({ precision: 5 });
    const d = toDecimal(new low("2"));
    expect(d.dividedBy(3).toFixed()).toBe("0.6666666666666666666666666666666666666667");
  });

  it("names rounding modes", () => {
    expect(toDecimal("2.345").toDecimalPlaces(2, Rounding.halfUp).toFixed()).toBe("2.35");
    expect(toDecimal("2.345").toDecimalPlaces(2, Rounding.halfEven).toFixed()).toBe("2.34");
    expect(toDecimal("2.349").toDecimalPlaces(2, Rounding.down).toFixed()).toBe("2.34");
    expect(toDecimal("2.341").toDecimalPlaces(2, Rounding.up).toFixed()).toBe("2.35");
  });
});
