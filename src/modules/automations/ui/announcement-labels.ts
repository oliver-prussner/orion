/** Plain labels for announcement categories. Import-free so client components can use it (page JS budget). */
export const ANNOUNCEMENT_CATEGORY_LABELS: Record<"results" | "periodic_report" | "dividend" | "capital" | "takeover" | "guidance" | "governance" | "other", string> = {
  results: "Results",
  periodic_report: "Periodic report",
  dividend: "Dividend",
  capital: "Capital raising or buy-back",
  takeover: "Takeover or scheme",
  guidance: "Guidance or trading update",
  governance: "Governance (board, AGM, directors)",
  other: "Other",
};
