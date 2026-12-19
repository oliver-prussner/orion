import Link from "next/link";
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
import { ClaimList } from "./version-page";
import { requireUserDb } from "@/core/auth/require-user-db";

const OUTCOME_STYLE: Record<DebateOutcome, string> = {
  answered: "text-green-700",
  partly_answered: "text-amber-700",
  unanswered: "text-red-700",
};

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
    <section className="mx-auto max-w-4xl px-6 py-10">
      <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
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
    <article className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <Link
          href={`/research/bear-case/${d.bearCaseId}#debates`}
          className="text-sm text-muted underline"
        >
          {bearCase ? `Bear case ${bearCase.bearCase.versionNumber}` : "Back"}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">
          Debate {d.versionNumber}
        </h1>
        <p className="text-sm text-muted">
          {d.status === "published"
            ? `Published ${d.publishedAt!.toISOString().slice(0, 10)}`
            : "Draft: check each side against its sources, then publish"}{" "}
          · as of {d.asOf} · {d.producedBy}
        </p>
        <p className="text-lg font-medium">{outcomeSummary(view.rounds)}</p>
        <p>{d.judgeSummary}</p>
      </header>

      {view.rounds.map((r, i) => (
        <section
          key={i}
          aria-labelledby={`round-${i}`}
          className="flex flex-col gap-3 border-t border-border pt-4"
        >
          <h2 id={`round-${i}`} className="text-lg font-semibold">
            {r.argument}. {argumentTitle(r.argument)}{" "}
            <span className={`text-sm font-medium ${OUTCOME_STYLE[r.outcome]}`}>
              {OUTCOME_LABELS[r.outcome]}
            </span>
          </h2>
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-semibold">Bull rebuttal</h3>
            <ResearchText text={r.bullRebuttal} />
            {r.bullClaims.length > 0 && <ClaimList claims={r.bullClaims} />}
          </div>
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-semibold">Bear reply</h3>
            <ResearchText text={r.bearReply} />
            {r.bearClaims.length > 0 && <ClaimList claims={r.bearClaims} />}
          </div>
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-semibold">Judge</h3>
            <p className="text-sm">{r.judgeReasoning}</p>
            {r.suggestedKillCriterion && (
              <p className="text-sm">
                <span className="font-medium">Suggested kill criterion: </span>
                {r.suggestedKillCriterion}
              </p>
            )}
            {r.suggestedKillCriterion &&
              r.outcome !== "answered" &&
              d.status === "published" &&
              (thesisKills.has(r.suggestedKillCriterion.trim()) ? (
                <p className="text-sm text-muted">
                  In the current thesis as a kill criterion.
                </p>
              ) : thesis ? (
                <AdoptKillCriterionForm debateId={d.id} round={i} />
              ) : (
                <p className="text-sm text-muted">
                  Write a thesis for this company to add this as a kill
                  criterion.
                </p>
              ))}
          </div>
        </section>
      ))}

      {d.status === "draft" && (
        <div className="flex flex-wrap items-center gap-4 border-t border-border pt-4">
          <PublishDebateForm debateId={d.id} />
          <form action={deleteDebateDraftAction}>
            <input type="hidden" name="debateId" value={d.id} />
            <button
              type="submit"
              className="rounded border border-border px-3 py-1.5 text-sm text-red-600"
            >
              Delete draft
            </button>
          </form>
        </div>
      )}
    </article>
  );
}
