import { PageTitle } from "@/lib/ui/kit";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { z } from "zod";
import { bearCaseDebatesRepository } from "@/core/db/repositories/bear-case-debates";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { journalRepository } from "@/core/db/repositories/journal";
import { readPillars } from "@/core/theses/structure";
import { databaseConfigured } from "@/core/db/server";
import {
  OUTCOME_LABELS,
  outcomeCounts,
  type DebateOutcome,
} from "@/core/research/debate-file";
import { deleteDebateDraftAction } from "./debate-actions";
import { AdoptKillCriterionForm, PublishDebateForm } from "./debate-forms";
import { ResearchText } from "./research-text";
import { ClaimList } from "./claim-list";
import { DebateSides } from "./debate-sides";
import { fullDate, ReadingSkeleton, WaitingCard, WaitingLink } from "./reading";
import { requireUserDb } from "@/core/auth/require-user-db";
import { savedDay } from "@/lib/ui/dates";

const OUTCOME_STYLE: Record<DebateOutcome, string> = {
  answered: "text-positive",
  partly_answered: "text-foreground",
  unanswered: "text-negative",
};

const OUTCOME_FILL: Record<DebateOutcome, string> = { answered: "bg-positive", partly_answered: "bg-border-strong", unanswered: "bg-negative" };

/** One-line summary of a debate's outcomes, e.g. "1 unanswered, 1 partly answered, 0 answered". */
export function outcomeSummary(
  rounds: readonly { outcome: DebateOutcome }[],
): string {
  const c = outcomeCounts(rounds);
  return `${c.unanswered} unanswered, ${c.partly_answered} partly answered, ${c.answered} answered`;
}

/** Bull, bear and judge rounds on one bear case (issue #235). */
export function DebatePage({
  params,
}: {
  params: Promise<{ debateId: string }>;
}) {
  return (
    <section className="page">
      <Suspense fallback={<ReadingSkeleton />}>
        <DebateContent params={params} />
      </Suspense>
    </section>
  );
}

async function DebateContent({
  params,
}: {
  params: Promise<{ debateId: string }>;
}) {
  await connection();
  const { debateId } = await params;
  if (!databaseConfigured() || !z.uuid().safeParse(debateId).success)
    notFound();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <p className="text-sm text-muted">{ctx.message}</p>;
  const { db, user } = ctx;
  const view = await bearCaseDebatesRepository(db, user.id).get(debateId);
  if (!view) notFound();
  const d = view.debate;
  const [bearCase, theses] = await Promise.all([
    bearCasesRepository(db, user.id).get(d.bearCaseId),
    journalRepository(db, user.id).currentTheses([d.securityId]),
  ]);
  const thesis = theses.get(d.securityId);
  const thesisKills = new Set(
    thesis ? readPillars(thesis.pillars).map((p) => p.killCriteria.trim()) : [],
  );
  const argumentTitle = (n: number) =>
    bearCase?.arguments[n - 1]?.title ?? `Argument ${n}`;

  return (
    <article className="flex flex-col gap-7">
      <PageTitle
        back={{ href: `/research/bear-case/${d.bearCaseId}#debates`, label: bearCase ? `The case against, version ${bearCase.bearCase.versionNumber}` : "Back" }}
        title={`Debate ${d.versionNumber}`}
      >
        {d.status === "published" ? `Accepted ${fullDate(savedDay(d.publishedAt!))}` : "Draft, not yet accepted"}, as of {fullDate(d.asOf)}.
      </PageTitle>

      {d.status === "draft" && (
        <WaitingLink to="publish">Check each side against its sources, then accept it.</WaitingLink>
      )}

      <div className="flex flex-col gap-2">
        <h2 className="text-[0.84375rem] font-normal text-muted">How the judge scored the case against</h2>
        <OutcomeBar rounds={view.rounds} />
        <p className="font-semibold">{outcomeSummary(view.rounds)}</p>
        <p className="text-[1.0625rem] leading-relaxed">{d.judgeSummary}</p>
      </div>

      {view.rounds.map((r, i) => (
        <section key={i} aria-labelledby={`round-${i}`} className="card flex flex-col gap-4 p-4">
          <div>
            <p className={`text-[0.84375rem] font-semibold ${OUTCOME_STYLE[r.outcome]}`}>{OUTCOME_LABELS[r.outcome]}</p>
            <h2 id={`round-${i}`} className="scroll-mt-4 text-xl leading-snug font-semibold">
              {r.argument}. {argumentTitle(r.argument)}
            </h2>
          </div>
          <DebateSides
            label={`Both sides of point ${r.argument}`}
            bull={
              <>
                <ResearchText text={r.bullRebuttal} />
                <ClaimList claims={r.bullClaims} />
              </>
            }
            bear={
              <>
                <ResearchText text={r.bearReply} />
                <ClaimList claims={r.bearClaims} />
              </>
            }
          />
          <div className="flex flex-col items-start gap-2 border-t border-border pt-4">
            <h3 className="text-[0.84375rem] text-muted">Judge</h3>
            <p>{r.judgeReasoning}</p>
            {r.suggestedKillCriterion && (
              <p>
                <span className="font-semibold">Give up on the company if: </span>
                {r.suggestedKillCriterion}
              </p>
            )}
            {r.suggestedKillCriterion &&
              r.outcome !== "answered" &&
              d.status === "published" &&
              (thesisKills.has(r.suggestedKillCriterion.trim()) ? (
                <p className="text-[0.9375rem] text-positive">Added to your reasons for owning it.</p>
              ) : thesis ? (
                <AdoptKillCriterionForm debateId={d.id} round={i} />
              ) : (
                <p className="text-[0.9375rem] text-muted">Write your reasons for owning this company, then you can add this to them.</p>
              ))}
          </div>
        </section>
      ))}

      {d.status === "draft" && (
        <WaitingCard id="publish" title="Accept this debate">
          <p className="text-[0.9375rem] text-muted">Once accepted it can no longer be changed. You can then add its open points to your reasons for owning it.</p>
          <PublishDebateForm debateId={d.id} />
          <form action={deleteDebateDraftAction}>
            <input type="hidden" name="debateId" value={d.id} />
            <button type="submit" className="min-h-11 text-sm text-muted underline hover:text-negative">
              Delete draft
            </button>
          </form>
        </WaitingCard>
      )}
      <p className="text-[0.84375rem] text-muted">Written in {d.producedBy}.</p>
    </article>
  );
}

/** One block per point, in the judge's words and colours. */
function OutcomeBar({ rounds }: { rounds: readonly { outcome: DebateOutcome }[] }) {
  const order: DebateOutcome[] = ["unanswered", "partly_answered", "answered"];
  return (
    <div aria-hidden data-motion="grow" className="flex h-1.5 gap-1">
      {order.flatMap((o) => rounds.filter((r) => r.outcome === o).map((_, i) => <span key={o + i} className={`flex-1 rounded-full ${OUTCOME_FILL[o]}`} />))}
    </div>
  );
}
