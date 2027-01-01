// Form field names and labels, kept free of imports so the client form does not
// pull the finance library, decimal.js or Zod into the browser bundle.
export const SCENARIO_LABELS: Record<"bear" | "base" | "bull", string> = { bear: "If it goes badly", base: "Most likely", bull: "If it goes well" };

/** Yearly fields: form key suffix, stored key and plain-language name. */
export const YEARLY_FIELDS = [
  { key: "growth", field: "revenueGrowth", label: "Revenue growth %" },
  { key: "margin", field: "ebitMargin", label: "EBIT margin %" },
  { key: "tax", field: "taxRate", label: "Tax rate %" },
  { key: "da", field: "depreciationToRevenue", label: "D&A % of revenue" },
  { key: "capex", field: "capexToRevenue", label: "Capex % of revenue" },
  { key: "nwc", field: "netWorkingCapitalToRevenue", label: "Working capital % of revenue" },
] as const;


/** Risk tiers (mirrors RISK_TIERS in src/core/valuation/inputs.ts, kept here so the client form stays import-free). */
export const RISK_TIER_OPTIONS: readonly { value: "quality" | "value" | "growth" | "speculative"; label: string }[] = [
  { value: "quality", label: "Quality: durable business, lower risk" },
  { value: "value", label: "Value: priced below what it is worth" },
  { value: "growth", label: "Growth: value depends on growth coming through" },
  { value: "speculative", label: "Speculative: could lose most of its value" },
];

/** Project rows on the explorer form (the snapshot allows up to 20; five covers a typical explorer). */
export const MAX_EXPLORER_PROJECTS = 5;

/** Phase rows per project for milestone projects such as drug candidates (the snapshot allows up to 6). */
export const MAX_MILESTONE_PHASES = 4;
