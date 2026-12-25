// How a link reads from one company's side, shared by the relationship form
// and the connector's link proposals (save_link_drafts). Import-free so the
// client form can use it without pulling in Zod or the database layer.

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
