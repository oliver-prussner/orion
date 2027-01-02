import { fullDate } from "@/lib/ui/dates";
import { looksAhead, type ClaimCheckRow, type ClaimOutcomeRow, type ClaimVerdict } from "@/core/db/repositories/evidence-checks";
import type { ClaimView } from "@/core/db/repositories/research";
import { ClaimOutcomeForm } from "./claim-outcome-form";
import { decideClaimCheckAction, reviewClaimAction } from "./evidence-actions";
import { EvidenceLabel } from "./evidence-label";

/** The claims behind a piece of research: what kind of evidence each is, where it comes from, and whether it held up. */

const VERDICTS: { value: ClaimVerdict; label: string }[] = [
  { value: "checked", label: "Checked" },
  { value: "outdated", label: "Outdated" },
  { value: "conflicting", label: "Conflicting" },
];

const CHECK_WORDS: Record<ClaimCheckRow["verdict"], string> = { supported: "supported by the source", contradicted: "contradicted by the source", not_found: "not found in the source" };

/** A check Claude saved through the connector (issue #238): accept to record it as ollie's review, or dismiss it. */
function ClaimCheckNote({ check, versionId, label }: { check: ClaimCheckRow; versionId: string; label: string }) {
  const waiting = check.status === "pending";
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg bg-surface p-3 text-[0.84375rem]" role="group" aria-label={`Claude's check of claim ${label}`}>
      {waiting && <span className="rounded bg-attention-surface px-1.5 py-0.5 text-xs font-semibold text-attention-ink">Waiting for you</span>}
      <p>
        <span className="font-semibold">Claude: {CHECK_WORDS[check.verdict]}</span>{" "}
        <span className="text-muted">
          (read {fullDate(check.sourceReadOn)}
          {check.status === "accepted" ? ", accepted" : ""})
        </span>
        {check.excerpt ? ` “${check.excerpt}”` : ""}
        {check.note ? ` ${check.note}` : ""}
      </p>
      {waiting && (
        <div className="flex gap-2">
          {(["accept", "dismiss"] as const).map((decision) => (
            <form key={decision} action={decideClaimCheckAction}>
              <input type="hidden" name="versionId" value={versionId} />
              <input type="hidden" name="checkId" value={check.id} />
              <input type="hidden" name="decision" value={decision} />
              <button type="submit" className={decision === "accept" ? "btn-primary text-sm" : "rounded border border-border px-3.5 py-1.5 text-sm"}>
                {decision === "accept" ? "Accept" : "Dismiss"}
              </button>
            </form>
          ))}
        </div>
      )}
    </div>
  );
}

/** ollie's verdict on a claim after reading its source: three choices, one of them pressed. */
function ClaimReview({ claimId, versionId, verdict, label }: { claimId: string; versionId: string; verdict: ClaimVerdict | undefined; label: string }) {
  return (
    <div className="flex w-fit max-w-full flex-wrap rounded-lg bg-surface p-0.5" role="group" aria-label={`Review claim ${label}`}>
      {VERDICTS.map((v) => {
        const on = verdict === v.value;
        return (
          <form key={v.value} action={reviewClaimAction}>
            <input type="hidden" name="versionId" value={versionId} />
            <input type="hidden" name="claimId" value={claimId} />
            <input type="hidden" name="verdict" value={v.value} />
            <button
              type="submit"
              aria-pressed={on}
              className={`min-h-10 rounded-md px-3 text-[0.84375rem] transition-colors duration-150 md:min-h-8 ${on ? "bg-card font-semibold text-foreground ring-1 ring-border" : "text-muted hover:text-foreground"}`}
            >
              {v.label}
            </button>
          </form>
        );
      })}
    </div>
  );
}

const OUTCOMES: Record<ClaimOutcomeRow["outcome"], { label: string; style: string }> = {
  right: { label: "Came true", style: "text-positive" },
  partly: { label: "Partly came true", style: "text-foreground" },
  wrong: { label: "Did not come true", style: "text-negative" },
};

function OutcomeNote({ outcome }: { outcome: ClaimOutcomeRow }) {
  const o = OUTCOMES[outcome.outcome];
  return (
    <p className="text-[0.84375rem]">
      <span className={`font-semibold ${o.style}`}>{o.label}</span>
      <span className="text-muted">
        {" "}
        ({fullDate(outcome.resolvedOn)}): {outcome.evidence}
      </span>
    </p>
  );
}

export function ClaimList({
  claims,
  verdicts,
  versionId,
  claimChecks,
  outcomes,
}: {
  claims: ClaimView[];
  verdicts?: ReadonlyMap<string, ClaimVerdict>;
  /** The research version or bear case the claims belong to; without it they are read only. */
  versionId?: string;
  claimChecks?: ReadonlyMap<string, ClaimCheckRow>;
  outcomes?: ReadonlyMap<string, ClaimOutcomeRow>;
}) {
  if (claims.length === 0) return null;
  return (
    <details className="group card px-4">
      <summary className="flex min-h-11 list-none items-center gap-2 text-[0.9375rem] font-medium [&::-webkit-details-marker]:hidden">
        <svg aria-hidden viewBox="0 0 24 24" className="size-4 shrink-0 text-muted transition-transform duration-150 group-open:rotate-90" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 5l7 7-7 7" />
        </svg>
        <span>
          {claims.length} claim{claims.length === 1 ? "" : "s"}{" "}
          <span className="font-normal text-muted">and where {claims.length === 1 ? "it comes" : "they come"} from</span>
        </span>
      </summary>
      <ul className="divide-y divide-border">
        {claims.map((c) => (
          <li key={c.id} id={c.ref} className="-mx-4 flex scroll-mt-4 flex-col gap-2 px-4 py-4 text-[0.9375rem] target:bg-surface">
            <div className="flex flex-wrap items-center gap-2 text-[0.8125rem] text-muted">
              <span className="figure">{c.ref}</span>
              <EvidenceLabel category={c.category} />
              {c.period && <span>{c.period}</span>}
              {verdicts?.get(c.id) ? null : c.status !== "current" && <span>{c.status}</span>}
            </div>
            <p>{c.text}</p>
            {c.source && (
              <div className="text-[0.84375rem] text-muted">
                {c.excerpt && <p className="mb-1">“{c.excerpt}”</p>}
                <p>
                  <a href={c.source.url ?? "#"} className="text-foreground underline" target="_blank" rel="noreferrer noopener">
                    {c.source.title}
                  </a>
                  {c.page ? `, page ${c.page}` : ""}
                </p>
              </div>
            )}
            {versionId && claimChecks?.get(c.id) && <ClaimCheckNote check={claimChecks.get(c.id)!} versionId={versionId} label={c.ref} />}
            {versionId && <ClaimReview claimId={c.id} versionId={versionId} verdict={verdicts?.get(c.id)} label={c.ref} />}
            {outcomes?.get(c.id) && <OutcomeNote outcome={outcomes.get(c.id)!} />}
            {versionId && (looksAhead(c) || outcomes?.get(c.id)) && <ClaimOutcomeForm claimId={c.id} versionId={versionId} label={c.ref} />}
          </li>
        ))}
      </ul>
    </details>
  );
}
