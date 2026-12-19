import { describe, expect, it } from "vitest";
import { exampleValuationInputs } from "./example-inputs";
import { forecastRows, parseValuationInputs, runValuation } from "./inputs";

const fixed = (s: string, dp = 6) => Number.parseFloat(s).toFixed(dp);

describe("runValuation", () => {
  const out = runValuation(exampleValuationInputs);

  it("matches the finance library's hand-worked values (golden)", () => {
    // See src/core/finance/valuation/valuation.test.ts for the working.
    expect(fixed(out.scenarios.base.valuePerShare)).toBe("17.309091");
    expect(fixed(out.scenarios.bear.valuePerShare)).toBe("6.590909");
    expect(fixed(out.scenarios.bull.valuePerShare)).toBe("19.880519");
    expect(fixed(out.weightedValuePerShare!)).toBe("15.272403");
    expect(out.ordered).toBe(true);
  });

  it("compares with the price", () => {
    // Value 17.309091, price 12: MoS = 5.309091 / 17.309091 = 0.306722; entry at 25% = 12.981818.
    expect(fixed(out.price!.marginOfSafety)).toBe("0.306723");
    expect(fixed(out.price!.entryPrice)).toBe("12.981818");
    expect(out.price!.position).toBe("at_or_below_entry_price");
    expect(Number(out.price!.impliedReturn)).toBeGreaterThan(0.1);
  });

  it("adds the reverse DCF: a price below the value needs less growth and a lower margin than entered", () => {
    const { revenueGrowth, ebitMargin } = out.price!.reverse!;
    if ("error" in revenueGrowth || "error" in ebitMargin) throw new Error("expected solutions");
    expect(fixed(revenueGrowth.entered)).toBe("0.100000");
    expect(Number(revenueGrowth.gap)).toBeLessThan(0);
    expect(fixed(ebitMargin.entered)).toBe("0.200000");
    expect(Number(ebitMargin.gap)).toBeLessThan(0);
  });

  it("adds downside-to-upside and probability-weighted expected returns (issue #192)", () => {
    // Bear 6.590909, bull 19.880519, price 12: down 5.409091 / 12 = 0.450758, up 7.880519 / 12 = 0.656710.
    expect(fixed(out.price!.downsideToUpside!.downside)).toBe("0.450758");
    expect(fixed(out.price!.downsideToUpside!.upside)).toBe("0.656710");
    // Method 2: bear 6.590909 stays flat, base 17.309091 and bull 19.880519 grow at 10%.
    // One year: 0.25 x 6.590909 + (0.5 x 17.309091 + 0.25 x 19.880519) x 1.1 = 16.634870, / 12 - 1 = 0.386239.
    const [one, three, five] = out.price!.expectedReturns!;
    expect(fixed(one!.annualReturn)).toBe("0.386239");
    // Five years: 1.647727 + 13.624675 x 1.1^5 = 23.590403; (23.590403 / 12)^(1/5) - 1 = 0.144750.
    expect(fixed(five!.annualReturn)).toBe("0.144750");
    expect(out.price!.expectedReturnsMethod).toBe(2);
    expect(three!.years).toBe(3);
  });

  it("explains instead of failing when a scenario value is below zero", () => {
    // Debt 110 instead of 30: the bear equity is negative, the base still positive.
    const bad = runValuation({ ...exampleValuationInputs, debt: "110" });
    expect(Number(bad.scenarios.bear.valuePerShare)).toBeLessThan(0);
    expect(bad.price!.expectedReturns).toBeUndefined();
    expect(bad.price!.expectedReturnsError).toMatch(/below zero/);
  });

  it("requires a reason with a risk tier", () => {
    expect(() => parseValuationInputs({ ...exampleValuationInputs, riskTier: "speculative" })).toThrow(/reason for the risk tier/);
    expect(parseValuationInputs({ ...exampleValuationInputs, riskTier: "speculative", riskTierReason: "Pre-revenue explorer." }).riskTier).toBe("speculative");
  });

  it("builds a 5 x 5 sensitivity table centred on the base case", () => {
    expect(out.sensitivity.rows).toEqual(["0.08", "0.09", "0.1", "0.11", "0.12"]);
    expect(out.sensitivity.columns).toEqual(["0.01", "0.015", "0.02", "0.025", "0.03"]);
    const centre = out.sensitivity.cells[2]![2]!;
    expect("value" in centre && fixed(centre.value)).toBe("17.309091");
  });

  it("is reproducible from the stored JSON snapshot", () => {
    const again = runValuation(parseValuationInputs(JSON.parse(JSON.stringify(exampleValuationInputs))));
    expect(again).toEqual(out);
  });

  it("produces forecasts in whole currency units", () => {
    const rows = forecastRows(exampleValuationInputs, out);
    expect(rows).toHaveLength(3 * 2 * 3);
    expect(rows.find((r) => r.scenario === "base" && r.year === 1 && r.metric === "free_cash_flow")?.value).toBe("14400000");
  });

  it("rejects malformed snapshots", () => {
    expect(() => parseValuationInputs({ ...exampleValuationInputs, baseRevenue: "1,000" })).toThrow();
    expect(() => parseValuationInputs({ ...exampleValuationInputs, currency: "XYZ" })).toThrow();
  });
});
