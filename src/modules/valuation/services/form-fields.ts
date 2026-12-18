// Form field names and labels, kept free of imports so the client form does not
// pull the finance library, decimal.js or Zod into the browser bundle.
export const SCENARIO_LABELS: Record<"bear" | "base" | "bull", string> = { bear: "Bear", base: "Base", bull: "Bull" };

/** Yearly fields: form key suffix, stored key and plain-language name. */
export const YEARLY_FIELDS = [
  { key: "growth", field: "revenueGrowth", label: "Revenue growth %" },
  { key: "margin", field: "ebitMargin", label: "EBIT margin %" },
  { key: "tax", field: "taxRate", label: "Tax rate %" },
  { key: "da", field: "depreciationToRevenue", label: "D&A % of revenue" },
  { key: "capex", field: "capexToRevenue", label: "Capex % of revenue" },
  { key: "nwc", field: "netWorkingCapitalToRevenue", label: "Working capital % of revenue" },
] as const;

