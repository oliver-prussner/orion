import { evidenceCategory, type EvidenceCategory } from "@/core/sources/evidence";

// One colour per evidence category; categories are never merged (PRODUCT_SPEC §3).
const COLOURS: Record<EvidenceCategory, string> = {
  verified_fact: "bg-surface text-positive",
  company_reported: "bg-surface text-foreground",
  company_guidance: "bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200",
  analyst_consensus: "bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-200",
  external_opinion: "bg-fuchsia-100 text-fuchsia-900 dark:bg-fuchsia-950 dark:text-fuchsia-200",
  orion_assumption: "bg-attention-surface text-attention-ink",
  analytical_inference: "bg-surface text-foreground",
  speculation: "bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200",
};

export function EvidenceLabel({ category }: { category: EvidenceCategory }) {
  const c = evidenceCategory(category);
  return (
    <span className={`inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-xs ${COLOURS[category]}`} title={`Evidence category ${c.number}`}>
      {c.number}. {c.label}
    </span>
  );
}
