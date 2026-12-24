/** Plain labels for event kinds and categories. Import-free so client components can use it (page JS budget). */
export const EVENT_CATEGORY_LABELS: Record<"results" | "periodic_report" | "dividend" | "capital" | "takeover" | "guidance" | "governance" | "ownership" | "other", string> = {
  results: "Results",
  periodic_report: "Periodic report",
  dividend: "Dividend",
  capital: "Capital raising or buy-back",
  takeover: "Takeover or scheme",
  guidance: "Guidance or trading update",
  governance: "Governance (board, AGM, directors)",
  ownership: "Ownership (substantial holders, insiders)",
  other: "Other",
};

export const EVENT_KIND_LABELS: Record<"announcement" | "filing" | "insider_trade" | "short_position" | "macro_release" | "shared_link" | "public_record", string> = {
  announcement: "Announcement",
  filing: "Filing",
  insider_trade: "Insider trade",
  short_position: "Short position",
  macro_release: "Data release",
  shared_link: "Shared link",
  public_record: "Public record",
};
