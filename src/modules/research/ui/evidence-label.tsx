import { evidenceCategory, type EvidenceCategory } from "@/core/sources/evidence";

// Each category keeps its own number and words; they are never merged (PRODUCT_SPEC §3).
// Colour only says how far to trust it: green for checked, red for a guess (D-072).
const COLOURS: Record<EvidenceCategory, string> = {
  verified_fact: "text-positive",
  company_reported: "text-foreground",
  company_guidance: "text-foreground",
  analyst_consensus: "text-muted",
  external_opinion: "text-muted",
  orion_assumption: "text-muted",
  analytical_inference: "text-muted",
  speculation: "text-negative",
};

export function EvidenceLabel({ category }: { category: EvidenceCategory }) {
  const c = evidenceCategory(category);
  return (
    <span className={`inline-block whitespace-nowrap rounded bg-surface px-1.5 py-0.5 text-xs ${COLOURS[category]}`} title={`Evidence category ${c.number}`}>
      {c.number}. {c.label}
    </span>
  );
}
