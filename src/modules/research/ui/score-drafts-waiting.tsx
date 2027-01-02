import Link from "next/link";
import type { ScoreDraft } from "@/core/db/repositories/score-drafts";
import { shownScore } from "@/core/research/opportunity-ranking";
import type { ProposedScores } from "@/core/research/proposed-scores";
import { companyHref } from "@/lib/company-links";
import { Approval } from "@/lib/ui/approval";
import { Folded } from "@/lib/ui/folded";
import { saveAllScoreDraftsAction } from "./score-actions";

/** Scores Claude proposed, by company in the order given, with one button to save them all as ollie's own. */
export function ScoreDraftsWaiting({ drafts, names, proposed }: { drafts: readonly ScoreDraft[]; names: ReadonlyMap<string, { code: string; name: string }>; proposed: ReadonlyMap<string, ProposedScores> }) {
  const n = drafts.length;
  const companies = [...new Set(drafts.map((d) => d.securityId))].map((id) => ({ id, name: names.get(id)?.name ?? "Unknown security", code: names.get(id)?.code, kinds: [...new Set(drafts.filter((d) => d.securityId === id).map((d) => d.kind))].sort().reverse() }));
  const rows = companies.map((c) => (
    <li key={c.id} id={`company-${c.id}`} className="scroll-mt-6">
      <Link href={companyHref(c.id, "scores")} className="flex min-h-11 flex-col justify-center py-2.5 leading-snug">
        <span className="font-semibold">{c.name}</span>
        <span className="mt-0.5 text-[0.84375rem] text-muted">
          {c.code} · {c.kinds.map((k) => `${k} ${shownScore(proposed.get(c.id)?.runs[k])?.toFixed(0) ?? "not known yet"}`).join(", ")}
        </span>
      </Link>
    </li>
  ));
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
        <Folded label="Score proposals" shown={6} inCard items={rows} />
      </Approval>
    </div>
  );
}
