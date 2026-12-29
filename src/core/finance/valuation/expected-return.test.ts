import { describe, expect, it } from "vitest";
import { buyBelowPrice, downsideToUpside, expectedReturns, scenarioGrowthRate, ValuationError } from "./index";

const fixed = (d: { toFixed(n: number): string }) => d.toFixed(6);

// Bear 6 (flat), base 15 and bull 20 growing at 10%, at 25/50/25%: weighted value today = 1.5 + 7.5 + 5 = 14.
const outcomes = [
  { valuePerShare: "6", growthRate: "0", probability: "0.25" },
  { valuePerShare: "15", growthRate: "0.10", probability: "0.5" },
  { valuePerShare: "20", growthRate: "0.10", probability: "0.25" },
];

describe("expectedReturns", () => {
  it("keeps the bear value flat and grows base and bull (hand-worked)", () => {
    // One year: 1.5 + (7.5 + 5) x 1.1 = 15.25, from 14 = 8.9286%. Three years: 1.5 + 12.5 x 1.331 = 18.1375; (18.1375 / 14)^(1/3) - 1 = 9.0142%.
    const r = expectedReturns(outcomes, "14");
    expect(r.map((h) => h.years)).toEqual([1, 3, 5]);
    expect(fixed(r[0]!.expectedValue)).toBe("15.250000");
    expect(r.map((h) => fixed(h.annualReturn))).toEqual(["0.089286", "0.090142", "0.090916"]);
  });

  it("is a return if the price reaches value, so a deep discount gives a large one-year figure (hand-worked)", () => {
    // Price 1.75: one year 15.25 / 1.75 - 1 = 771.4%. Three years: (18.1375 / 1.75)^(1/3) - 1 = 118.0%.
    const [one, three] = expectedReturns(outcomes, "1.75", [1, 3]);
    expect(fixed(one!.annualReturn)).toBe("7.714286");
    expect(fixed(three!.annualReturn)).toBe("1.180284");
  });

  it("grows each scenario at its own rate (hand-worked)", () => {
    // Equal odds of 10 flat and 10 at 21%: after one year 0.5 x 10 + 0.5 x 12.1 = 11.05, from 10 = 10.5%.
    const [one] = expectedReturns(
      [
        { valuePerShare: "10", growthRate: "0", probability: "0.5" },
        { valuePerShare: "10", growthRate: "0.21", probability: "0.5" },
      ],
      "10",
      [1],
    );
    expect(fixed(one!.annualReturn)).toBe("0.105000");
  });

  it("counts a value below zero as a share worth nothing (hand-worked)", () => {
    // Bear -6 at 25% is 0. One year: (7.5 + 5) x 1.1 = 13.75, from 14 = -1.7857%.
    const [one] = expectedReturns([{ ...outcomes[0]!, valuePerShare: "-6" }, outcomes[1]!, outcomes[2]!], "14", [1]);
    expect(fixed(one!.expectedValue)).toBe("13.750000");
    expect(fixed(one!.annualReturn)).toBe("-0.017857");
  });

  it("does not grow the bear scenario (method 2)", () => {
    expect(scenarioGrowthRate("bear", "0.1").toString()).toBe("0");
    expect(scenarioGrowthRate("bull", "0.1").toString()).toBe("0.1");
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

  it("loses no more than the whole price when the bear value is below zero (hand-worked)", () => {
    // Price 12: down 12 / 12 = 100%, not 18 / 12 = 150%; up 3 / 12 = 25%, ratio 4.
    const r = downsideToUpside("-6", "15", "12");
    expect(fixed(r.downside)).toBe("1.000000");
    expect(fixed(r.ratio!)).toBe("4.000000");
  });

  it("has no ratio when even the bull value is below the price, and no downside when the bear is above it", () => {
    expect(downsideToUpside("6", "10", "12").ratio).toBeNull();
    expect(fixed(downsideToUpside("13", "20", "12").downside)).toBe("0.000000");
  });
});

describe("buyBelowPrice", () => {
  // Hand-checked: expected value at 3 years = 6 x 0.25 + 10 x 1.1^3 x 0.5 + 15 x 1.1^3 x 0.25 = 13.14625;
  // target 10% + 3 points = 13%, 1.13^3 = 1.442897; 13.14625 / 1.442897 = 9.1110...
  const outcomes = [
    { valuePerShare: "6", growthRate: "0", probability: "0.25" },
    { valuePerShare: "10", growthRate: "0.1", probability: "0.5" },
    { valuePerShare: "15", growthRate: "0.1", probability: "0.25" },
  ];

  it("finds the price at which the expected return is the required return plus 3 points", () => {
    const [atThree] = expectedReturns(outcomes, 1, [3]);
    expect(atThree!.expectedValue.toString()).toBe("13.14625");
    const buy = buyBelowPrice(atThree!.expectedValue, "0.10");
    expect(buy.targetReturn.toString()).toBe("0.13");
    expect(buy.years).toBe(3);
    expect(buy.price.toFixed(4)).toBe("9.1110");
    // At exactly that price the 3-year expected return is the target.
    const [check] = expectedReturns(outcomes, buy.price, [3]);
    expect(check!.annualReturn.toFixed(10)).toBe("0.1300000000");
  });

  it("takes another margin and horizon, and refuses bad inputs", () => {
    // 11.125 / 1.1
    expect(buyBelowPrice("11.125", "0.10", "0", 1).price.toFixed(4)).toBe("10.1136");
    expect(() => buyBelowPrice("-1", "0.1")).toThrow(ValuationError);
    expect(() => buyBelowPrice("1", "-1.5")).toThrow(ValuationError);
    expect(() => buyBelowPrice("1", "0.1", "0.03", 0)).toThrow(ValuationError);
  });
});
