import { describe, expect, it } from "vitest";
import { toDecimal } from "./decimal";
import { priceScale, priceStanding } from "./price-scale";

const d = (v: string) => toDecimal(v);
const cases = { low: d("6"), base: d("20"), high: d("26") };

describe("priceStanding", () => {
  it.each([
    ["5.99", "below_bad"],
    ["6", "cheap"],
    ["17.99", "cheap"],
    ["18", "fair"],
    ["22", "fair"],
    ["22.01", "dear"],
    ["26", "dear"],
    ["26.01", "above_good"],
  ])("puts %s as %s", (price, expected) => {
    expect(priceStanding(d(price), cases)).toBe(expected);
  });
});

describe("priceScale", () => {
  it("places every figure between 5 and 95", () => {
    // Runs from 6 to 26, so each dollar is 4.5 points: 20 is 5 + 14 x 4.5 = 68.
    expect(priceScale(d("16"), cases, d("11"))).toEqual({ low: 5, high: 95, base: 68, price: 50, buyBelow: 27.5 });
  });

  it("stretches to a price outside the cases", () => {
    expect(priceScale(d("46"), cases, null)).toEqual({ low: 5, high: 50, base: 36.5, price: 95, buyBelow: null });
  });

  it("draws nothing when there is no range", () => {
    expect(priceScale(d("5"), { low: d("5"), base: d("5"), high: d("5") }, null)).toBeNull();
  });
});
