import type { NewFind } from "@/core/research/unfollowed";
import { companyHref } from "@/lib/company-links";
import { LinkRow, List } from "@/lib/ui/kit";

/** Says plainly whether any is good enough, so a list of the best is not read as advice to buy. */
function lead(finds: readonly NewFind[]) {
  const needs = finds[0]!.pickNeeds;
  const enough = finds.filter((f) => f.reachesCutoff).length;
  if (enough === 0) return `Best new finds so far. None scores the ${needs} a pick needs.`;
  return `Best new finds. A pick needs ${needs}, and a draft score counts only once you accept it.`;
}

/** The best new finds, which cannot be picks until ollie accepts their drafts. */
export function NewFinds({ finds }: { finds: readonly NewFind[] }) {
  if (finds.length === 0) return null;
  return (
    <div className="mt-3">
      <p className="mb-2.5 text-sm text-muted">{lead(finds)}</p>
      <List label="Best new finds">
        {finds.map((c) => (
          <LinkRow key={c.securityId} href={companyHref(c.securityId)} title={c.name} detail={c.sector ? `${c.code} · ${c.sector}` : c.code} right={c.draftScore} rightDetail={c.reachesCutoff ? "Draft score" : `Draft, below ${c.pickNeeds}`} />
        ))}
      </List>
    </div>
  );
}
