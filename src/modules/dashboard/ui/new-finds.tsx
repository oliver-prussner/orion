import type { NewFind } from "@/core/research/unfollowed";
import { companyHref } from "@/lib/company-links";
import { LinkRow, List } from "@/lib/ui/kit";

/** The best new finds, which cannot be picks until ollie accepts their drafts. */
export function NewFinds({ finds }: { finds: readonly NewFind[] }) {
  if (finds.length === 0) return null;
  return (
    <div className="mt-3">
      <p className="mb-2.5 text-sm text-muted">Best new finds. A draft score counts, and can become a pick, once you accept it.</p>
      <List label="Best new finds">
        {finds.map((c) => (
          <LinkRow key={c.securityId} href={companyHref(c.securityId)} title={c.name} detail={c.sector ? `${c.code} · ${c.sector}` : c.code} right={c.draftScore} rightDetail="Draft score" />
        ))}
      </List>
    </div>
  );
}
