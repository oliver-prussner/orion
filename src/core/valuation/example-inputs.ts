import type { ValuationInputs } from "./inputs";

const year = (label: string, overrides: Partial<ValuationInputs["scenarios"]["base"]["years"][number]> = {}) => ({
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
 * Made-up company used in tests (figures in millions of AUD). The base case is
 * the hand-worked example in the finance library's valuation tests: 17.309091
 * per share at 10% with 2% terminal growth.
 */
export const exampleValuationInputs: ValuationInputs = {
  format: 1,
  currency: "AUD",
  unit: "1000000",
  timing: "end_of_year",
  baseRevenue: "100",
  baseNetWorkingCapital: "10",
  debt: "30",
  cash: "10",
  otherClaims: "0",
  nonOperatingAssets: "0",
  sharesOutstanding: "10000000",
  scenarios: {
    bear: {
      discountRate: "0.10",
      terminal: { method: "perpetuity_growth", growthRate: "0.02" },
      years: [year("FY2027", { revenueGrowth: "0", ebitMargin: "0.10" }), year("FY2028", { revenueGrowth: "0", ebitMargin: "0.10" })],
      rationale: "Sales stall and margins halve.",
    },
    base: { discountRate: "0.10", terminal: { method: "perpetuity_growth", growthRate: "0.02" }, years: [year("FY2027"), year("FY2028")], rationale: "" },
    bull: { discountRate: "0.10", terminal: { method: "perpetuity_growth", growthRate: "0.03" }, years: [year("FY2027"), year("FY2028")], rationale: "" },
  },
  weights: { bear: "0.25", base: "0.5", bull: "0.25" },
  price: "12",
  priceDate: "2026-12-15",
  requiredMarginOfSafety: "0.25",
};
