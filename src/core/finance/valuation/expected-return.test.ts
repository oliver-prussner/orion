import { describe, expect, it } from "vitest";
import { downsideToUpside, expectedReturns, ValuationError } from "./index";

const fixed = (d: { toFixed(n: number): string }) => d.toFixed(6);

// Bear 6, base 15, bull 20 at 25/50/25%: weighted value today = 1.5 + 7.5 + 5 = 14.
const outcomes = [
  { valuePerShare: "6", discountRate: "0.10", probability: "0.25" },
  { valuePerShare: "15", discountRate: "0.10", probability: "0.5" },
  { valuePerShare: "20", discountRate: "0.10", probability: "0.25" },
];

describe("expectedReturns", () => {
  it("earns the discount rate when the price equals the weighted value (hand-worked)", () => {
    // 14 x 1.1^h / 14 = 1.1^h, so 10% a year at every horizon.
    const r = expectedReturns(outcomes, "14");
    expect(r.map((h) => h.years)).toEqual([1, 3, 5]);
    expect(r.map((h) => fixed(h.annualReturn))).toEqual(["0.100000", "0.100000", "0.100000"]);
    expect(fixed(r[0]!.expectedValue)).toBe("15.400000");
  });

  it("spreads the gap to value over the horizon (hand-worked)", () => {
    // Price 1.75: 14 / 1.75 = 8. One year: 8 x 1.1 - 1 = 780%. Three years: 8^(1/3) x 1.1 - 1 = 2 x 1.1 - 1 = 120%.
    const [one, three] = expectedReturns(outcomes, "1.75", [1, 3]);
    expect(fixed(one!.annualReturn)).toBe("7.800000");
    expect(fixed(three!.annualReturn)).toBe("1.200000");
  });

  it("grows each scenario at its own discount rate (hand-worked)", () => {
    // Equal odds of 10 at 0% and 10 at 21%: after one year 0.5 x 10 + 0.5 x 12.1 = 11.05, from 10 = 10.5%.
    const [one] = expectedReturns(
      [
        { valuePerShare: "10", discountRate: "0", probability: "0.5" },
        { valuePerShare: "10", discountRate: "0.21", probability: "0.5" },
      ],
      "10",
      [1],
    );
    expect(fixed(one!.annualReturn)).toBe("0.105000");
  });

  it("refuses probabilities that do not add up and bad prices", () => {
    expect(() => expectedReturns([{ ...outcomes[0]!, probability: "0.9" }], "10")).toThrow(/add up to 100%/);
    expect(() => expectedReturns(outcomes, "0")).toThrow(ValuationError);
    expect(() => expectedReturns(outcomes, "10", [0])).toThrow(/whole years/);
  });
});

describe("downsideToUpside", () => {
  it("compares the fall to the bear value with the rise to the bull value (hand-worked)", () => {
    // Price 12: down 6 / 12 = 50%, up 8 / 12 = 66.67%, ratio 0.75.
    const r = downsideToUpside("6", "20", "12");
    expect(fixed(r.downside)).toBe("0.500000");
    expect(fixed(r.upside)).toBe("0.666667");
    expect(fixed(r.ratio!)).toBe("0.750000");
  });

  it("has no ratio when even the bull value is below the price, and no downside when the bear is above it", () => {
    expect(downsideToUpside("6", "10", "12").ratio).toBeNull();
    expect(fixed(downsideToUpside("13", "20", "12").downside)).toBe("0.000000");
  });
});
