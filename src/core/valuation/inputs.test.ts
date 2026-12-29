import { describe, expect, it } from "vitest";
import { exampleValuationInputs } from "./example-inputs";
import { forecastRows, parseValuationInputs, readOutputs, runValuation, scenarioValues, valuationInputsSchema, withMedianWeights, wrongUnitProblem } from "./inputs";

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

  it("counts a scenario value below zero as a share worth nothing, in versions saved without returns too", () => {
    // Debt 110 instead of 30: the bear equity is negative, the base still positive.
    const bad = runValuation({ ...exampleValuationInputs, debt: "110" });
    expect(Number(bad.scenarios.bear.valuePerShare)).toBeLessThan(0);
    expect(bad.price!.expectedReturns).toHaveLength(3);
    expect(bad.price!.downsideToUpside!.downside).toBe("1");
    const saved = { ...bad, price: { ...bad.price!, expectedReturns: undefined, expectedReturnsMethod: undefined, downsideToUpside: { downside: "1.5", upside: "0.1", ratio: "15" }, expectedReturnsError: "An older version's message." } };
    expect(readOutputs(parseValuationInputs({ ...exampleValuationInputs, debt: "110" }), saved)).toEqual(bad);
    const fine = runValuation(exampleValuationInputs);
    expect(readOutputs(parseValuationInputs(exampleValuationInputs), fine)).toBe(fine);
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

describe("probability passes (issue #242)", () => {
  const weightPasses = [
    { bear: "0.2", base: "0.5", bull: "0.3" },
    { bear: "0.25", base: "0.55", bull: "0.2" },
    { bear: "0.3", base: "0.45", bull: "0.25" },
  ];

  it("fills the weights with the median and accepts them", () => {
    const filled = withMedianWeights({ ...exampleValuationInputs, weights: undefined, weightPasses });
    expect(filled.weights).toEqual({ bear: "0.25", base: "0.5", bull: "0.25" });
    expect(valuationInputsSchema.safeParse(filled).success).toBe(true);
  });

  it("refuses weights that are not the median of the passes, and passes that do not add up", () => {
    const wrong = valuationInputsSchema.safeParse({ ...exampleValuationInputs, weights: { bear: "0.2", base: "0.5", bull: "0.3" }, weightPasses });
    expect(wrong.success).toBe(false);
    expect(wrong.error?.issues[0]?.message).toContain("must be their median: bear 0.25, base 0.5, bull 0.25");
    const bad = valuationInputsSchema.safeParse({ ...exampleValuationInputs, weightPasses: [weightPasses[0], weightPasses[1], { bear: "0.5", base: "0.5", bull: "0.5" }] });
    expect(bad.error?.issues[0]?.message).toContain("Pass 3: probabilities must add up");
  });
});

describe("scenarioValues", () => {
  it("gives the values the full valuation gives", () => {
    const full = runValuation(exampleValuationInputs).scenarios;
    const quick = scenarioValues(exampleValuationInputs);
    for (const c of ["bear", "base", "bull"] as const) expect(quick[c].toString()).toBe(full[c].valuePerShare);
    expect(quick.base.toFixed(2)).toBe("17.31");
  });
});

describe("wrongUnitProblem (D-142)", () => {
  const problem = (change: Partial<typeof exampleValuationInputs>) => {
    const inputs = parseValuationInputs({ ...exampleValuationInputs, ...change });
    return wrongUnitProblem(inputs, runValuation(inputs));
  };

  it("catches a share count in millions and a price in cents, and lets a cheap or dear share through", () => {
    // Base 17.309091 and bull 19.880519 a share on 10,000,000 shares.
    expect(problem({})).toBeNull();
    expect(problem({ sharesOutstanding: "10" })).toMatch(/base value of 17310000 a share .* At 10 shares the whole company costs 120 AUD/);
    expect(problem({ price: "1200" })).toMatch(/bull value of 19\.88 a share is more than 50 times below the price of 1200/);
    expect([problem({ price: "0.35" }), problem({ price: "990" })]).toEqual([null, null]);
    expect(problem({ price: "0.34" })).toMatch(/wrong unit/);
  });
});
