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
