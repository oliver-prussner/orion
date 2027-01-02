/**
 * Income tax brackets for Australian residents, 2026-27, without the 2%
 * Medicare levy. Source: ATO, "Tax rates - Australian residents", read
 * 2027-01-02. Check them each July.
 */
export const RESIDENT_TAX_BRACKETS = [
  { ratePercent: "0", income: "Up to $18,200" },
  { ratePercent: "15", income: "$18,201 to $45,000" },
  { ratePercent: "30", income: "$45,001 to $135,000" },
  { ratePercent: "37", income: "$135,001 to $190,000" },
  { ratePercent: "45", income: "Over $190,000" },
] as const;
