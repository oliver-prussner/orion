import { describe, expect, it } from "vitest";
import { toDecimal, ValuationError } from "@/core/finance";
import { parseExplorerInputs, runExplorerValuation, type ExplorerInputs } from "./explorer-inputs";

// Made-up explorer, amounts in millions. Worked by hand:
// base: risked 100 x 40% + 50 x 20% = 50; NAV 50 + 10 cash - 5 debt - 15 costs = 40;
//   raise 20 at 0.40 = 50m new shares; value (40 + 20) / 150m = 0.40.
// bear: every project fails, NAV -10; (-10 + 20) / 150m = 0.0666...; bull: NAV 140; 160 / 150m = 1.0666...
const inputs: ExplorerInputs = parseExplorerInputs({
  format: 1,
  method: "risked_nav",
  currency: "AUD",
  unit: "1000000",
  assets: [
    { name: "Project A", unriskedValue: "100", probability: "0.4", rationale: "Made-up study." },
    { name: "Project B", unriskedValue: "50", probability: "0.2" },
  ],
  cash: "10",
  debt: "5",
  corporateCosts: "15",
  sharesOnIssue: "100000000",
  fundingNeeded: "20",
  issuePrice: "0.40",
  requiredReturn: "0.15",
  weights: { bear: "0.25", base: "0.5", bull: "0.25" },
  price: "0.30",
  priceDate: "2026-12-18",
  balanceSource: "Made-up quarterly report.",
});
const r6 = (v: string | undefined) => toDecimal(v!).toDecimalPlaces(6).toString();

describe("runExplorerValuation", () => {
  const o = runExplorerValuation(inputs);

  it("values bear, base and bull per share after the raise", () => {
    expect(r6(o.scenarios.base.valuePerShare)).toBe("0.4");
    expect(r6(o.scenarios.bear.valuePerShare)).toBe("0.066667");
    expect(r6(o.scenarios.bull.valuePerShare)).toBe("1.066667");
    expect(o.scenarios.base.riskedAssetValue).toBe("50");
    expect(o.scenarios.base.netAssetValue).toBe("40");
    expect(o.scenarios.base.newShares).toBe("50000000");
    expect(r6(o.scenarios.base.dilution)).toBe("0.333333");
    expect([r6(o.low), r6(o.high)]).toEqual(["0.066667", "1.066667"]);
    // 0.25 x 0.0667 + 0.5 x 0.40 + 0.25 x 1.0667 = 0.48333
    expect(r6(o.weightedValuePerShare!)).toBe("0.483333");
  });

  it("compares with the price; bear held flat in expected returns (D-036)", () => {
    const p = o.price!;
    expect(r6(p.marginOfSafety)).toBe("0.25");
    expect(r6(p.downsideToUpside!.downside)).toBe("0.777778");
    expect(r6(p.downsideToUpside!.upside)).toBe("2.555556");
    // Year 1: 0.25 x 0.0667 + 0.5 x 0.46 + 0.25 x 1.2267 = 0.55333; 0.55333 / 0.30 - 1 = 0.84444.
    expect(r6(p.expectedReturns![0]!.expectedValue)).toBe("0.553333");
    expect(r6(p.expectedReturns![0]!.annualReturn)).toBe("0.844444");
    expect(p.expectedReturnsMethod).toBe(2);
    expect(p.impliedReturn).toBeNull();
  });

  it("floors a negative value per share at zero but keeps the net asset value", () => {
    const deep = runExplorerValuation({ ...inputs, debt: "60" });
    // bear: 10 - 60 - 15 = -65, plus the 20 raised = -45 over 150m = -0.3; base stays positive (5 / 150m)
    expect(deep.scenarios.bear.valuePerShare).toBe("0");
    expect(r6(deep.scenarios.bear.navPerShare)).toBe("-0.3");
    expect(r6(deep.scenarios.base.valuePerShare)).toBe("0.033333");
  });

  it("refuses probabilities that do not add up and a raise without a price", () => {
    expect(() => runExplorerValuation({ ...inputs, weights: { bear: "0.3", base: "0.5", bull: "0.25" } })).toThrow(ValuationError);
    expect(() => runExplorerValuation({ ...inputs, issuePrice: undefined })).toThrow(ValuationError);
  });

  it("needs a source for the balance sheet and a reason for a risk tier", () => {
    expect(() => parseExplorerInputs({ ...inputs, balanceSource: " " })).toThrow();
    expect(() => parseExplorerInputs({ ...inputs, riskTier: "speculative" })).toThrow();
  });
});
