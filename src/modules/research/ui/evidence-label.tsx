import { evidenceCategory, type EvidenceCategory } from "@/core/sources/evidence";

// One colour per evidence category; categories are never merged (PRODUCT_SPEC §3).
const COLOURS: Record<EvidenceCategory, string> = {
  verified_fact: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  company_reported: "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200",
  company_guidance: "bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200",
  analyst_consensus: "bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-200",
  external_opinion: "bg-fuchsia-100 text-fuchsia-900 dark:bg-fuchsia-950 dark:text-fuchsia-200",
  orion_assumption: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  analytical_inference: "bg-slate-200 text-slate-900 dark:bg-slate-800 dark:text-slate-200",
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
