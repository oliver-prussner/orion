import { fullDate, savedDay } from "@/lib/ui/dates";
import { companyHref } from "@/lib/company-links";
import Link from "next/link";
import type { ThesisDraft } from "@/core/db/repositories/thesis-drafts";
import { Topic } from "@/lib/ui/kit";
import { Approval } from "@/lib/ui/approval";
import { saveAllThesisDraftsAction } from "./thesis-draft-actions";
import { ThesisDraftDecision } from "./thesis-draft-form";
import { indicatorRule } from "./thesis-structure";

/** A proposed thesis in full, so ollie can read all of it before saving. */
function DraftText({ draft }: { draft: ThesisDraft }) {
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="whitespace-pre-wrap">{draft.statement}</p>
      <p className="whitespace-pre-wrap">
        <span className="font-medium">Would change my mind: </span>
        {draft.wouldChangeMyMind}
      </p>
      {draft.sellConditions && (
        <p className="whitespace-pre-wrap">
          <span className="font-medium">When I would sell: </span>
          {draft.sellConditions}
        </p>
      )}
      <ul className="list-disc pl-5" aria-label="Pillars">
        {draft.pillars.map((p) => (
          <li key={p.title}>
            <span className="font-medium">{p.title}.</span> Give it up if: {p.killCriteria}
            {p.indicators.length > 0 && (
              <span className="text-muted">
                {" "}
                Watched by: {p.indicators.map((i) => (i.kind === "metric" ? `${i.label} (${indicatorRule(i)})` : `${i.label} (your own check)`)).join("; ")}.
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** On the company page: the thesis proposed for it, with Save and Discard. */
export function ProposedThesis({ draft }: { draft: ThesisDraft }) {
  return (
    <div role="group" aria-label="Proposed thesis" className="flex flex-col gap-3 card p-4">
      <p className="text-xs text-muted">
        Proposed by {draft.proposer} on {fullDate(savedDay(draft.createdAt))} from your published research. It is not your thesis until you save it.
      </p>
      <DraftText draft={draft} />
      <ThesisDraftDecision draftId={draft.id} />
    </div>
  );
}

/** On Companies: every proposed thesis in full, with one button to save them all. */
export function ThesisDraftsWaiting({ drafts, labels }: { drafts: readonly ThesisDraft[]; labels: ReadonlyMap<string, string> }) {
  const n = drafts.length;
  const name = (d: ThesisDraft) => labels.get(d.securityId) ?? "Unknown security";
  return (
    <div id="thesis-drafts" className="scroll-mt-4">
      <Approval
        tag="Decide"
        title={n === 1 ? `Your reasons for owning ${name(drafts[0]!)}` : `Your reasons for owning ${n} companies`}
        label={n === 1 ? "Save as my thesis" : `Save all ${n} as my theses`}
        doneLabel="Saved"
        doneText={n === 1 ? "Your reasons are saved. Orion now tests news against them." : `${n} sets of reasons saved. Orion now tests news against them.`}
        action={saveAllThesisDraftsAction}
        fields={{ draftId: drafts.map((d) => d.id) }}
      >
        <p className="text-muted">Claude drafted {n === 1 ? "these" : "them"} from your published research. To discard one, open the company.</p>
        {drafts.map((d) => (
          <article key={d.id} aria-label={name(d)} className="w-full border-t border-border pt-3">
            <h4 className="mb-1.5 font-semibold">
              <Link href={companyHref(d.securityId, "thesis")} className="underline">
                {name(d)}
              </Link>
            </h4>
            <DraftText draft={d} />
          </article>
        ))}
      </Approval>
    </div>
  );
}

/** Theses saved from proposals in the last week, so pressing the button shows what it did. */
export function SavedTheses({ drafts, labels }: { drafts: readonly ThesisDraft[]; labels: ReadonlyMap<string, string> }) {
  if (drafts.length === 0) return null;
  return (
    <Topic id="saved-theses" title="Your reasons for owning" answer={`${drafts.length} ${drafts.length === 1 ? "company" : "companies"}, now tested against the news`}>
      <p className="text-sm">
        Orion now tests news and results against{" "}
        {drafts.map((d, i) => (
          <span key={d.id}>
            {i > 0 && ", "}
            <Link href={companyHref(d.securityId, "thesis")} className="underline">
              {labels.get(d.securityId) ?? "Unknown security"}
            </Link>
          </span>
        ))}
        .
      </p>
    </Topic>
  );
}
