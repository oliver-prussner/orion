// Choices for the relationship form, phrased from the page's own company.
// Import-free so the client form can use it without pulling in Zod or the
// database layer (page JavaScript budget).

export type RelationKind = "competitor_of" | "supplier_to" | "customer_of" | "exposed_to" | "director_of";

export const RELATION_CHOICES: readonly { value: string; label: string; kind: RelationKind; thisIs: "from" | "to" }[] = [
  { value: "competes", label: "competes with", kind: "competitor_of", thisIs: "from" },
  { value: "supplies", label: "supplies", kind: "supplier_to", thisIs: "from" },
  { value: "supplied-by", label: "is supplied by", kind: "supplier_to", thisIs: "to" },
  { value: "customer-of", label: "is a customer of", kind: "customer_of", thisIs: "from" },
  { value: "has-customer", label: "has as a customer", kind: "customer_of", thisIs: "to" },
  { value: "exposed-to", label: "is exposed to", kind: "exposed_to", thisIs: "from" },
  { value: "has-director", label: "has as a director", kind: "director_of", thisIs: "to" },
];

export const OTHER_KINDS = [
  { value: "security", label: "Listed company (code)" },
  { value: "private_company", label: "Unlisted company" },
  { value: "theme", label: "Theme" },
  { value: "industry", label: "Industry" },
  { value: "commodity", label: "Commodity" },
  { value: "macro_series", label: "Macro series" },
  { value: "person", label: "Person" },
] as const;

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
