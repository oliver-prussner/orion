import { describe, expect, it } from "vitest";
import { toDecimal } from "../decimal";
import {
  assessPrice,
  costOfEquity,
  discountedCashFlow,
  impliedDiscountRate,
  sensitivityTable,
  ValuationError,
  valueScenarios,
  wacc,
  type DcfInputs,
  type ForecastYearAssumptions,
} from "./index";

// Golden tests: every expected value below was worked by hand (shown in comments).

const year = (label: string, overrides: Partial<ForecastYearAssumptions> = {}): ForecastYearAssumptions => ({
  label,
  revenueGrowth: "0.10",
  ebitMargin: "0.20",
  taxRate: "0.30",
  depreciationToRevenue: "0.05",
  capexToRevenue: "0.05",
  netWorkingCapitalToRevenue: "0.10",
  ...overrides,
});

/**
 * Base case, figures in millions of AUD:
 *   Year 1: revenue 110, EBIT 22, NOPAT 15.4, D&A 5.5, capex 5.5, NWC 11 (from 10) so ΔNWC 1, FCF 14.4
 *   Year 2: revenue 121, EBIT 24.2, NOPAT 16.94, D&A 6.05, capex 6.05, NWC 12.1 so ΔNWC 1.1, FCF 15.84
 *   At 10%: PV1 = 14.4 / 1.1 = 13.0909…, PV2 = 15.84 / 1.21 = 13.0909…
 *   Terminal (g 2%): 15.84 x 1.02 / 0.08 = 201.96, PV = 201.96 / 1.21 = 166.9090…
 *   EV = 193.0909…; equity = EV - (30 debt - 10 cash) = 173.0909…; per share = 173.0909… x 1e6 / 10e6 = 17.30909…
 */
const base: DcfInputs = {
  currency: "AUD",
  unit: "1000000",
  baseRevenue: "100",
  baseNetWorkingCapital: "10",
  years: [year("FY2027"), year("FY2028")],
  discountRate: "0.10",
  timing: "end_of_year",
  terminal: { method: "perpetuity_growth", growthRate: "0.02" },
  debt: "30",
  cash: "10",
  sharesOutstanding: "10000000",
};

const fixed = (d: { toFixed(n: number): string }, n = 10) => d.toFixed(n);

describe("wacc", () => {
  it("weights CAPM cost of equity and after-tax cost of debt by market values (hand-worked)", () => {
    // Ke = 4% + 1.2 x 6% = 11.2%; Kd after tax = 6% x 0.7 = 4.2%; WACC = 0.8 x 11.2% + 0.2 x 4.2% = 9.8%.
    const r = wacc({ riskFreeRate: "0.04", equityRiskPremium: "0.06", beta: "1.2", preTaxCostOfDebt: "0.06", taxRate: "0.30", equityValue: "800", debtValue: "200" });
    expect(fixed(r.costOfEquity)).toBe("0.1120000000");
    expect(fixed(r.afterTaxCostOfDebt)).toBe("0.0420000000");
    expect(fixed(r.equityWeight)).toBe("0.8000000000");
    expect(fixed(r.wacc)).toBe("0.0980000000");
  });

  it("adds an extra premium to the cost of equity", () => {
    expect(fixed(costOfEquity({ riskFreeRate: "0.04", equityRiskPremium: "0.06", beta: "1", additionalPremium: "0.02" }))).toBe("0.1200000000");
  });

  it("rejects impossible inputs", () => {
    const ok = { riskFreeRate: "0.04", equityRiskPremium: "0.06", beta: "1", preTaxCostOfDebt: "0.06", taxRate: "0.3", equityValue: "1", debtValue: "0" };
    expect(fixed(wacc(ok).wacc)).toBe("0.1000000000");
    expect(() => wacc({ ...ok, equityValue: "0" })).toThrow(ValuationError);
    expect(() => wacc({ ...ok, taxRate: "1" })).toThrow(/Tax rate/);
  });
});

describe("discountedCashFlow", () => {
  it("projects free cash flow and values the firm, end-of-year discounting (hand-worked)", () => {
    const r = discountedCashFlow(base);
    const [y1, y2] = r.years;
    expect(fixed(y1!.revenue)).toBe("110.0000000000");
    expect(fixed(y1!.nopat)).toBe("15.4000000000");
    expect(fixed(y1!.changeInNetWorkingCapital)).toBe("1.0000000000");
    expect(fixed(y1!.freeCashFlow)).toBe("14.4000000000");
    expect(fixed(y2!.freeCashFlow)).toBe("15.8400000000");
    expect(fixed(y2!.ebitda)).toBe("30.2500000000");
    expect(fixed(y1!.presentValue)).toBe("13.0909090909");
    expect(fixed(y2!.presentValue)).toBe("13.0909090909");
    expect(fixed(r.terminalValue)).toBe("201.9600000000");
    expect(fixed(r.presentValueOfTerminalValue)).toBe("166.9090909091");
    expect(fixed(r.enterpriseValue)).toBe("193.0909090909");
    expect(fixed(r.netDebt)).toBe("20.0000000000");
    expect(fixed(r.equityValue)).toBe("173.0909090909");
    expect(fixed(r.valuePerShare)).toBe("17.3090909091");
    // 166.9090… / 193.0909… = 0.86440677…; 201.96 / 30.25 = 6.67636…
    expect(fixed(r.terminalShareOfEnterpriseValue, 6)).toBe("0.864407");
    expect(fixed(r.impliedTerminalMultiple!, 6)).toBe("6.676364");
    expect(r.currency).toBe("AUD");
  });

  it("discounts mid-year, terminal value at N - 0.5 for perpetuity growth (hand-worked)", () => {
    // At 21%, 1.21^0.5 = 1.1 and 1.21^1.5 = 1.331.
    // PV1 = 14.4 / 1.1 = 13.090909…; PV2 = 15.84 / 1.331 = 11.900826…
    // TV = 15.84 x 1.02 / 0.19 = 85.035789…, PV = 85.035789… / 1.331 = 63.888647…; EV = 88.880383…
    const r = discountedCashFlow({ ...base, discountRate: "0.21", timing: "mid_year" });
    expect(fixed(r.years[0]!.discountPeriod, 1)).toBe("0.5");
    expect(fixed(r.years[0]!.presentValue)).toBe("13.0909090909");
    expect(fixed(r.years[1]!.presentValue)).toBe("11.9008264463");
    expect(fixed(r.presentValueOfTerminalValue)).toBe("63.8886472379");
    expect(fixed(r.enterpriseValue)).toBe("88.8803827751");
    // (88.880383 - 20) x 1e6 / 10e6 = 6.888038…
    expect(fixed(r.valuePerShare)).toBe("6.8880382775");
  });

  it("values the terminal year with an exit multiple and reports the growth it implies (hand-worked)", () => {
    // TV = EBITDA 30.25 x 8 = 242, PV = 242 / 1.21 = 200; EV = 26.181818… + 200 = 226.181818…
    // Implied g = (242 x 0.1 - 15.84) / (242 + 15.84) = 8.36 / 257.84 = 0.0324232…
    const r = discountedCashFlow({ ...base, terminal: { method: "exit_multiple", evToEbitda: "8" } });
    expect(fixed(r.terminalValue)).toBe("242.0000000000");
    expect(fixed(r.presentValueOfTerminalValue)).toBe("200.0000000000");
    expect(fixed(r.enterpriseValue)).toBe("226.1818181818");
    expect(fixed(r.impliedTerminalGrowth!, 7)).toBe("0.0324232");
  });

  it("applies the full equity bridge", () => {
    // 193.090909 - 20 net debt - 3 minorities + 5 investments = 175.090909
    const r = discountedCashFlow({ ...base, otherClaims: "3", nonOperatingAssets: "5" });
    expect(fixed(r.equityValue)).toBe("175.0909090909");
  });

  it("is deterministic: the same inputs give identical outputs", () => {
    expect(discountedCashFlow(base).valuePerShare.equals(discountedCashFlow(base).valuePerShare)).toBe(true);
  });

  it("fails loudly on inputs that cannot be valued", () => {
    expect(() => discountedCashFlow({ ...base, terminal: { method: "perpetuity_growth", growthRate: "0.10" } })).toThrow(/below the discount rate/);
    expect(() => discountedCashFlow({ ...base, years: [] })).toThrow(ValuationError);
    expect(() => discountedCashFlow({ ...base, sharesOutstanding: "0" })).toThrow(/Shares/);
    expect(() => discountedCashFlow({ ...base, discountRate: "0" })).toThrow(/Discount rate/);
    expect(() => discountedCashFlow({ ...base, years: [year("FY2027", { taxRate: "1.2" })] })).toThrow(/FY2027 tax rate/);
    expect(() => discountedCashFlow({ ...base, discountRate: 0.1 })).toThrow(/pass fractional values as strings/);
  });
});

describe("sensitivityTable", () => {
  it("recomputes the value for each pair and keeps impossible cells as reasons", () => {
    const t = sensitivityTable(base, { variable: "discountRate", values: ["0.10", "0.02"] }, { variable: "terminalGrowth", values: ["0.02", "0"] });
    const centre = t.cells[0]![0]!;
    expect("valuePerShare" in centre && fixed(centre.valuePerShare)).toBe("17.3090909091");
    expect(t.cells[1]![0]).toEqual({ error: expect.stringMatching(/below the discount rate/) });
    // 10% and 0% growth: TV = 15.84 / 0.1 = 158.4, PV 130.909091; EV 157.090909; per share (157.090909 - 20) / 10 = 13.709091
    const zeroGrowth = t.cells[0]![1]!;
    expect("valuePerShare" in zeroGrowth && fixed(zeroGrowth.valuePerShare, 6)).toBe("13.709091");
  });

  it("shifts every forecast year's margin", () => {
    // Margin 0.20 → 0.10 each year: FCF1 = 110 x 0.1 x 0.7 + 0 - 1 = 6.7; FCF2 = 121 x 0.07 - 1.1 = 7.37
    // PV = 6.7/1.1 + 7.37/1.21 + (7.37 x 1.02 / 0.08) / 1.21 = 6.090909 + 6.090909 + 77.659091 = 89.840909
    // per share (89.840909 - 20) / 10 = 6.984091
    const t = sensitivityTable(base, { variable: "ebitMarginShift", values: ["-0.10"] }, { variable: "discountRate", values: ["0.10"] });
    const cell = t.cells[0]![0]!;
    expect("valuePerShare" in cell && fixed(cell.valuePerShare, 6)).toBe("6.984091");
  });

  it("refuses a variable that does not fit the terminal method", () => {
    expect(() => sensitivityTable(base, { variable: "exitMultiple", values: ["8"] }, { variable: "discountRate", values: ["0.1"] })).toThrow(/exit multiple method/);
    expect(() => sensitivityTable(base, { variable: "discountRate", values: ["0.1"] }, { variable: "discountRate", values: ["0.1"] })).toThrow(/two different/);
  });
});

describe("valueScenarios", () => {
  const bear = { ...base, years: [year("FY2027", { revenueGrowth: "0", ebitMargin: "0.10" }), year("FY2028", { revenueGrowth: "0", ebitMargin: "0.10" })] };
  const bull = { ...base, terminal: { method: "perpetuity_growth", growthRate: "0.03" } } as const;

  it("values each full scenario and weights them", () => {
    // Bear: revenue 100 both years; FCF1 = 7 + 5 - 5 - 0 = 7 (NWC stays 10); FCF2 = 7.
    //   PV = 7/1.1 + 7/1.21 + (7 x 1.02 / 0.08)/1.21 = 6.363636 + 5.785124 + 73.760331 = 85.909091; per share 6.590909
    // Bull: TV = 15.84 x 1.03 / 0.07 = 233.074286, PV 192.623377; EV 218.805195; per share 19.880519
    // Weighted 25/50/25: 0.25 x 6.590909 + 0.5 x 17.309091 + 0.25 x 19.880519 = 15.272403
    const r = valueScenarios({ bear, base, bull, weights: { bear: "0.25", base: "0.5", bull: "0.25" } });
    expect(fixed(r.low, 6)).toBe("6.590909");
    expect(fixed(r.high, 6)).toBe("19.880519");
    expect(fixed(r.weightedValuePerShare!, 6)).toBe("15.272403");
    expect(r.ordered).toBe(true);
  });

  it("flags mislabelled scenarios and bad weights", () => {
    expect(valueScenarios({ bear: bull, base, bull: bear }).ordered).toBe(false);
    expect(() => valueScenarios({ bear, base, bull, weights: { bear: "0.3", base: "0.5", bull: "0.3" } })).toThrow(/100%/);
    expect(() => valueScenarios({ bear: { ...bear, currency: "USD" }, base, bull })).toThrow(/same currency/);
  });
});

describe("assessPrice", () => {
  it("computes margin of safety, upside and entry price (hand-worked)", () => {
    // Value 20, price 12: MoS = 8/20 = 40%; upside = 20/12 - 1 = 66.67%; entry at 25% MoS = 15.
    const a = assessPrice("20", "12", "0.25");
    expect(fixed(a.marginOfSafety)).toBe("0.4000000000");
    expect(fixed(a.upside)).toBe("0.6666666667");
    expect(fixed(a.entryPrice)).toBe("15.0000000000");
    expect(a.position).toBe("at_or_below_entry_price");
    expect(assessPrice("20", "18", "0.25").position).toBe("between_entry_price_and_value");
    const over = assessPrice("20", "25", "0.25");
    expect(over.position).toBe("above_value");
    expect(fixed(over.marginOfSafety)).toBe("-0.2500000000");
  });

  it("rejects a zero value or price", () => {
    expect(() => assessPrice("0", "1", "0.2")).toThrow(ValuationError);
    expect(() => assessPrice("1", "0", "0.2")).toThrow(/Price/);
  });
});

describe("impliedDiscountRate", () => {
  it("finds the rate at which the DCF equals the price", () => {
    const price = discountedCashFlow(base).valuePerShare;
    expect(fixed(impliedDiscountRate(base, price), 8)).toBe("0.10000000");
    // A lower price implies a higher return.
    expect(impliedDiscountRate(base, toDecimal("12")).greaterThan("0.1")).toBe(true);
  });

  it("fails when no rate fits", () => {
    expect(() => impliedDiscountRate(base, toDecimal("1000000000"))).toThrow(/No discount rate/);
  });
});
