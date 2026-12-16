/**
 * The eight evidence categories (PRODUCT_SPEC §3, D-007). Every claim Orion stores
 * or shows carries exactly one. Order and numbers follow the spec.
 */
export const EVIDENCE_CATEGORIES = [
  { id: "verified_fact", number: 1, label: "Verified fact", needsSource: true },
  { id: "company_reported", number: 2, label: "Company-reported historical information", needsSource: true },
  { id: "company_guidance", number: 3, label: "Company guidance", needsSource: true },
  { id: "analyst_consensus", number: 4, label: "Analyst consensus", needsSource: true },
  { id: "external_opinion", number: 5, label: "External research or opinion", needsSource: true },
  { id: "orion_assumption", number: 6, label: "Orion assumption", needsSource: false },
  { id: "analytical_inference", number: 7, label: "Analytical inference", needsSource: false },
  { id: "speculation", number: 8, label: "Speculation", needsSource: false },
] as const;

export type EvidenceCategory = (typeof EVIDENCE_CATEGORIES)[number]["id"];

export function evidenceCategory(id: EvidenceCategory) {
  return EVIDENCE_CATEGORIES.find((c) => c.id === id)!;
}
