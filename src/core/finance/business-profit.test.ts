import { describe, expect, it } from "vitest";
import { businessProfit } from "./business-profit";
import { toDecimal } from "./decimal";

const lines = (l: Record<string, number>) => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, toDecimal(v)]));
const of = (l: Record<string, number>) => businessProfit(lines(l))?.toString() ?? null;

// Made-up figures.
describe("businessProfit", () => {
  it("takes off gains after tax at the year's own rate, and adds back losses", () => {
    // Tax 60 / 200 = 30%. 140 - 100 x 0.7 = 70; and 140 + 100 x 0.7 = 210.
    expect(of({ net_income: 140, pretax_income: 200, income_tax: 60, investment_gains: 100 })).toBe("70");
    expect(of({ net_income: 140, pretax_income: 200, income_tax: 60, investment_gains: -100 })).toBe("210");
  });

  it("takes gains off in full when the year's tax rate cannot be used", () => {
    // A tax credit made 80 out of 30; without the 130 gain it lost 50.
    expect(of({ net_income: 80, pretax_income: 30, income_tax: -50, investment_gains: 130 })).toBe("-50");
    expect(of({ net_income: 40, pretax_income: 100, income_tax: 60, investment_gains: 10 })).toBe("30");
    expect(of({ net_income: -20, pretax_income: -20, income_tax: 0, investment_gains: 5 })).toBe("-25");
    expect(of({ net_income: 80, investment_gains: 30 })).toBe("50");
  });

  it("is net income as reported when there are no gains, and nothing without net income", () => {
    expect(of({ net_income: 140, investment_gains: 0 })).toBe("140");
    expect(of({ net_income: 140 })).toBe("140");
    expect(of({ investment_gains: 10 })).toBeNull();
  });
});
