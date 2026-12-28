import Link from "next/link";
import type { ThesisDraft } from "@/core/db/repositories/thesis-drafts";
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
    <div role="group" aria-label="Proposed thesis" className="flex flex-col gap-3 rounded-lg border border-border p-4">
      <p className="text-xs text-muted">
        Proposed by {draft.proposer} on {draft.createdAt.toISOString().slice(0, 10)} from your published research. It is not your thesis until you save it.
      </p>
      <DraftText draft={draft} />
      <ThesisDraftDecision draftId={draft.id} />
    </div>
  );
}

/** On the Research page: every proposed thesis, with one button to save them all. */
export function ThesisDraftsWaiting({ drafts, labels }: { drafts: readonly ThesisDraft[]; labels: ReadonlyMap<string, string> }) {
  if (drafts.length === 0) return null;
  return (
    <section aria-labelledby="thesis-drafts">
      <h2 id="thesis-drafts" className="text-lg font-semibold">
        Theses drafted for you
      </h2>
      <p className="mb-3 mt-1 text-sm text-muted">
        Claude wrote these from your published research. Saving one lets Orion test news against it. To discard one, open the company. You can write a new version at any time.
      </p>
      <form action={saveAllThesisDraftsAction} aria-label="Save all proposed theses" className="flex flex-col gap-4">
        {drafts.map((d) => (
          <article key={d.id} aria-label={labels.get(d.securityId) ?? "Unknown security"} className="rounded-lg border border-border p-4">
            <h3 className="mb-2 font-medium">
              <Link href={`/research/security/${d.securityId}#thesis`} className="underline">
                {labels.get(d.securityId) ?? "Unknown security"}
              </Link>
            </h3>
            <DraftText draft={d} />
            <input type="hidden" name="draftId" value={d.id} />
          </article>
        ))}
        <button type="submit" className="w-fit rounded border border-border px-3 py-1.5 text-sm">
          {drafts.length === 1 ? "Save as my thesis" : `Save all ${drafts.length} as my theses`}
        </button>
      </form>
    </section>
  );
}

/** Theses saved from proposals in the last week, so pressing the button shows what it did. */
export function SavedTheses({ drafts, labels }: { drafts: readonly ThesisDraft[]; labels: ReadonlyMap<string, string> }) {
  if (drafts.length === 0) return null;
  return (
    <section aria-labelledby="saved-theses">
      <h2 id="saved-theses" className="text-lg font-semibold">
        Theses you saved this week
      </h2>
      <p className="mt-1 text-sm">
        Done. Orion now tests news and results against{" "}
        {drafts.map((d, i) => (
          <span key={d.id}>
            {i > 0 && ", "}
            <Link href={`/research/security/${d.securityId}#thesis`} className="underline">
              {labels.get(d.securityId) ?? "Unknown security"}
            </Link>
          </span>
        ))}
        .
      </p>
    </section>
  );
}
