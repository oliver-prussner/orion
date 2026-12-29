import Link from "next/link";
import type { ScoreDraft } from "@/core/db/repositories/score-drafts";
import { companyHref } from "@/lib/company-links";
import { Approval } from "@/lib/ui/approval";
import { saveAllScoreDraftsAction } from "./score-actions";

/** Scores Claude proposed, by company, with one button to save them all as ollie's own. */
export function ScoreDraftsWaiting({ drafts, labels }: { drafts: readonly ScoreDraft[]; labels: ReadonlyMap<string, string> }) {
  const n = drafts.length;
  const companies = [...new Set(drafts.map((d) => d.securityId))].map((id) => ({ id, label: labels.get(id) ?? "Unknown security", kinds: [...new Set(drafts.filter((d) => d.securityId === id).map((d) => d.kind))].sort().reverse() }));
  return (
    <div id="score-drafts" className="scroll-mt-4">
      <Approval
        tag="Decide"
        title={n === 1 ? "One proposed score" : `${n} proposed scores`}
        label={n === 1 ? "Save as my score" : `Save all ${n} as my scores`}
        doneLabel="Saved"
        doneText={n === 1 ? "Score saved. Orion's picks now use it." : `${n} scores saved. Orion's picks now use them.`}
        action={saveAllScoreDraftsAction}
        fields={{ draftId: drafts.map((d) => d.id) }}
      >
        <p className="text-muted">Claude&apos;s judgements, each with its reasons. Open a company to check or change one. Orion measures the rest itself.</p>
        <ul className="w-full divide-y divide-border border-y border-border" aria-label="Score proposals">
          {companies.map((c) => (
            <li key={c.id}>
              <Link href={companyHref(c.id, "scores")} className="flex min-h-11 items-center justify-between gap-3">
                <span className="font-semibold">{c.label}</span>
                <span className="text-muted">{c.kinds.join(" and ")}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Approval>
    </div>
  );
}
