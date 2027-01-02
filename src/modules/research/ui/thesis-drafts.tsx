import { fullDate, savedDay } from "@/lib/ui/dates";
import { companyHref } from "@/lib/company-links";
import Link from "next/link";
import type { ThesisDraft, WaitingThesisDraft } from "@/core/db/repositories/thesis-drafts";
import { Topic } from "@/lib/ui/kit";
import { Approval } from "@/lib/ui/approval";
import { saveAllThesisDraftsAction } from "./thesis-draft-actions";
import { ThesisDraftDecision } from "./thesis-draft-form";
import { indicatorRule } from "./thesis-structure";

/** A proposed thesis in full, so ollie can read all of it before saving. In a list the detail opens on a press. */
function DraftText({ draft, folded = false }: { draft: ThesisDraft; folded?: boolean }) {
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="whitespace-pre-wrap">{draft.statement}</p>
      {folded ? (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold">When to sell, and the reasons to watch</summary>
          <div className="flex flex-col gap-2">
            <DraftDetail draft={draft} />
          </div>
        </details>
      ) : (
        <DraftDetail draft={draft} />
      )}
    </div>
  );
}

function DraftDetail({ draft }: { draft: ThesisDraft }) {
  return (
    <>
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
      <ul className="list-disc pl-5" aria-label="Reasons">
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
    </>
  );
}

/** Says so when ollie accepted newer work after the proposal was written, so old figures are not saved unread. */
function Overtaken({ draft }: { draft: WaitingThesisDraft }) {
  if (draft.overtakenBy.length === 0) return null;
  const what = draft.overtakenBy.map((kind) => (kind === "research" ? "newer research" : "a newer valuation")).join(" and ");
  return <p className="text-sm font-medium">Out of date: you accepted {what} after this was written. It needs writing again from that before you save it.</p>;
}

/** On the company page: the thesis proposed for it, with Save and Discard. */
export function ProposedThesis({ draft }: { draft: WaitingThesisDraft }) {
  return (
    <div role="group" aria-label="Proposed reasons" className="flex flex-col gap-3 card p-4">
      <p className="text-xs text-muted">
        Proposed by {draft.proposer} on {fullDate(savedDay(draft.createdAt))} from research you accepted. They are not yours until you save them.
      </p>
      <Overtaken draft={draft} />
      <DraftText draft={draft} />
      <ThesisDraftDecision draftId={draft.id} />
    </div>
  );
}

/** Every proposed thesis in full, with one button to save them all. One that newer accepted work has overtaken is named, and is not in the button. */
export function ThesisDraftsWaiting({ drafts: all, labels }: { drafts: readonly WaitingThesisDraft[]; labels: ReadonlyMap<string, string> }) {
  const drafts = all.filter((d) => d.overtakenBy.length === 0);
  const old = all.filter((d) => d.overtakenBy.length > 0);
  const n = drafts.length;
  const name = (d: ThesisDraft) => labels.get(d.securityId) ?? "Unknown security";
  return (
    <div id="thesis-drafts" className="flex scroll-mt-4 flex-col gap-3">
      {n > 0 && <Approval
        tag="Decide"
        title={n === 1 ? `Your reasons for owning ${name(drafts[0]!)}` : `Your reasons for owning ${n} companies`}
        label={n === 1 ? "Save as my reasons" : `Save all ${n} as my reasons`}
        doneLabel="Saved"
        doneText={n === 1 ? "Your reasons are saved. Orion now tests news against them." : `${n} sets of reasons saved. Orion now tests news against them.`}
        action={saveAllThesisDraftsAction}
        fields={{ draftId: drafts.map((d) => d.id) }}
      >
        <p className="text-muted">Claude drafted {n === 1 ? "these" : "them"} from research you accepted. To discard one, open the company.</p>
        {drafts.map((d) => (
          <article key={d.id} aria-label={name(d)} className="w-full border-t border-border pt-3">
            <h4 className="mb-1.5 font-semibold">
              <Link href={companyHref(d.securityId, "thesis")} className="underline">
                {name(d)}
              </Link>
            </h4>
            <DraftText draft={d} folded={n > 1} />
          </article>
        ))}
      </Approval>}
      {old.length > 0 && (
        <p className="text-sm text-muted">
          Out of date, and not saved by the button: you accepted newer research or a newer valuation after {old.length === 1 ? "this was" : "these were"} drafted. Claude needs to write {old.length === 1 ? "it" : "them"} again:{" "}
          {old.map((d, i) => (
            <span key={d.id}>
              {i > 0 && ", "}
              <Link href={companyHref(d.securityId, "thesis")} className="underline">
                {name(d)}
              </Link>
            </span>
          ))}
          .
        </p>
      )}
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
