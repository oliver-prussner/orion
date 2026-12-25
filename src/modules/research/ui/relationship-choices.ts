// Choices for the relationship form, phrased from the page's own company.
// Import-free so the client form can use it without pulling in Zod or the
// database layer (page JavaScript budget).

export { RELATION_CHOICES, OTHER_KINDS, type RelationKind } from "@/core/research/relation-choices";

export const BASIS_CHOICES = [
  { value: "company_reported", label: "Company reported" },
  { value: "verified_fact", label: "Verified fact" },
  { value: "company_guidance", label: "Company guidance" },
  { value: "external_opinion", label: "External opinion" },
  { value: "analyst_consensus", label: "Analyst consensus" },
  { value: "analytical_inference", label: "My inference (no source needed)" },
  { value: "speculation", label: "Speculation (no source needed)" },
] as const;

export const ENTITY_KIND_LABELS: Record<string, string> = {
  security: "Listed company",
  private_company: "Unlisted company",
  theme: "Theme",
  industry: "Industry",
  commodity: "Commodity",
  macro_series: "Macro series",
  person: "Person",
};
