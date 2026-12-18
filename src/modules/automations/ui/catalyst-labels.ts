/** Plain labels for catalyst kinds. Import-free so client components can use it (page JS budget). */
export const CATALYST_KIND_LABELS: Record<"results" | "agm" | "ex_dividend" | "dividend_payment" | "investor_day" | "other", string> = {
  results: "Results",
  agm: "AGM",
  ex_dividend: "Ex-dividend date",
  dividend_payment: "Dividend payment",
  investor_day: "Investor day",
  other: "Other",
};
