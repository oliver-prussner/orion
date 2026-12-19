import type { ValuationInputs } from "./inputs";
import type { ExplorerInputs } from "./explorer-inputs";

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

/** A made-up explorer (issue #198), amounts in millions: base value 0.40 a share after a 20m raise at 0.40. */
export const exampleExplorerInputs: ExplorerInputs = {
  format: 1,
  method: "risked_nav",
  currency: "AUD",
  unit: "1000000",
  assets: [
    { name: "Project A", unriskedValue: "100", probability: "0.4", rationale: "Made-up study." },
    { name: "Project B", unriskedValue: "50", probability: "0.2", rationale: "" },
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
  requiredMarginOfSafety: "0.25",
  riskTier: "speculative",
  riskTierReason: "Made-up: no project is funded yet.",
  balanceSource: "Made-up quarterly report.",
};
