import { describe, expect, it } from "vitest";
import { priceChange, PriceChangeError } from "./price-change";

describe("priceChange", () => {
  it("gives the absolute and fractional move (hand-checked)", () => {
    // 1.10 -> 1.55: +0.45, 0.45 / 1.10 = 0.409090...
    const up = priceChange("1.10", "1.55");
    expect(up.absolute.toString()).toBe("0.45");
    expect(up.fraction.toFixed(6)).toBe("0.409091");
    // 40.00 -> 30.00: -10.00, -25%
    const down = priceChange("40.00", "30.00");
    expect(down.absolute.toString()).toBe("-10");
    expect(down.fraction.toString()).toBe("-0.25");
    expect(priceChange("3", "3").fraction.isZero()).toBe(true);
  });

  it("keeps full precision for small prices", () => {
    // 0.003 -> 0.0045 is +50%
    expect(priceChange("0.003", "0.0045").fraction.toString()).toBe("0.5");
  });

  it("refuses a zero or negative starting price", () => {
    expect(() => priceChange("0", "1")).toThrow(PriceChangeError);
    expect(() => priceChange("-1", "1")).toThrow(PriceChangeError);
    expect(() => priceChange("1", "-1")).toThrow(PriceChangeError);
  });
});
