import { companyHref } from "@/lib/company-links";
import { Fold, LinkRow, List, PageTitle, Section, Tag } from "@/lib/ui/kit";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { z } from "zod";
import { bearCaseDebatesRepository, type StoredDebateRound } from "@/core/db/repositories/bear-case-debates";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { evidenceChecksRepository } from "@/core/db/repositories/evidence-checks";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { databaseConfigured } from "@/core/db/server";
import { SEVERITY_LABELS, VERDICT_LABELS, type BearCaseSeverity } from "@/core/research/bear-case-file";
import { deleteBearCaseDraftAction } from "./bear-case-actions";
import { PublishBearCaseForm } from "./bear-case-forms";
import { DebateImportForm, DebateInstructionsForm } from "./debate-forms";
import { outcomeSummary } from "./debate-page";
import { ResearchText } from "./research-text";
import { ClaimList } from "./claim-list";
import { fullDate, ReadingSkeleton, WaitingCard, WaitingLink } from "./reading";
import { requireUserDb } from "@/core/auth/require-user-db";
import { savedDay } from "@/lib/ui/dates";

/** One independent bear case (issue #195): its arguments, claims and verdict. */
export function BearCasePage({ params }: { params: Promise<{ bearCaseId: string }> }) {
  return (
    <section className="page">
      <Suspense fallback={<ReadingSkeleton />}>
        <BearCaseContent params={params} />
      </Suspense>
    </section>
  );
}

async function BearCaseContent({ params }: { params: Promise<{ bearCaseId: string }> }) {
  await connection();
  const { bearCaseId } = await params;
  if (!databaseConfigured() || !z.uuid().safeParse(bearCaseId).success) notFound();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <p className="text-sm text-muted">{ctx.message}</p>;
  const { db, user } = ctx;
  const view = await bearCasesRepository(db, user.id).get(bearCaseId);
  if (!view) notFound();
  const b = view.bearCase;
  const checks = evidenceChecksRepository(db, user.id);
  const claimIds = view.arguments.flatMap((a) => a.claims.map((c) => c.id));
  const [security, debates, reviews, claimChecks, outcomes] = await Promise.all([
    securityMasterRepository(db)
      .findByIdsWithExchange([b.securityId])
      .then((m) => m.get(b.securityId)),
    bearCaseDebatesRepository(db, user.id).listForBearCase(b.id),
    checks.latestClaimReviews(claimIds),
    checks.latestClaimChecks(claimIds),
    checks.latestClaimOutcomes(claimIds),
  ]);
  const verdicts = new Map([...reviews].map(([id, r]) => [id, r.verdict] as const));

  return (
    <article className="flex flex-col gap-7">
      <PageTitle back={{ href: companyHref(b.securityId, "bear-case"), label: security?.ticker ?? "Back" }} title={`The case against, version ${b.versionNumber}`}>
        {security ? `${security.name}. ` : ""}
        {b.status === "published" ? `Accepted ${fullDate(savedDay(b.publishedAt!))}` : "Draft, not yet accepted"}, as of {fullDate(b.asOf)}.
      </PageTitle>

      {b.status === "draft" && (
        <WaitingLink to="publish">Check each argument against its sources, then accept it.</WaitingLink>
      )}

      <div className="flex flex-col gap-2">
        <p className="text-xl font-semibold">{VERDICT_LABELS[b.verdict]}</p>
        <SeverityBar severities={view.arguments.map((a) => a.severity)} />
        <p className="mt-1 text-[1.0625rem] leading-relaxed">{b.summary}</p>
      </div>

      <ol className="flex flex-col gap-7">
        {view.arguments.map((a, i) => (
          <li key={i}>
            <section aria-labelledby={`argument-${i}`} className="flex flex-col gap-3">
              <div>
                <p className={`text-[0.84375rem] font-semibold ${SEVERITY_STYLE[a.severity]}`}>{SEVERITY_LABELS[a.severity]}</p>
                <h2 id={`argument-${i}`} className="scroll-mt-4 text-xl leading-snug font-semibold">
                  {i + 1}. {a.title}
                </h2>
              </div>
              <div className="flex max-w-prose flex-col gap-3 leading-relaxed">
                <ResearchText text={a.body} />
              </div>
              <div className="card p-4 text-[0.9375rem]">
                <p className="text-[0.84375rem] text-muted">What would prove it wrong</p>
                <p className="mt-0.5">{a.whatWouldProveItWrong}</p>
              </div>
              <ClaimList claims={a.claims} verdicts={verdicts} versionId={b.id} claimChecks={claimChecks} outcomes={outcomes} />
            </section>
          </li>
        ))}
      </ol>

      <Section title="Why the market might be right" id="market-right">
        <p className="max-w-prose leading-relaxed whitespace-pre-wrap">{b.whyTheMarketMightBeRight}</p>
      </Section>

      <Section title="Both sides, then a judge" id="debates">
        <div className="flex flex-col gap-3">
          {debates.length > 0 && (
            <List label="Debates">
              {debates.map((d) => (
                <LinkRow
                  key={d.id}
                  href={`/research/debate/${d.id}`}
                  title={`Debate ${d.versionNumber}`}
                  detail={`${d.status === "published" ? `Accepted ${fullDate(savedDay(d.publishedAt!))}` : "Draft"}. ${outcomeSummary(d.rounds as StoredDebateRound[])}`}
                  tag={d.status === "draft" ? <Tag tone="attention">Review</Tag> : undefined}
                />
              ))}
            </List>
          )}
          <p className="max-w-prose text-[0.9375rem] text-muted">
            A new Claude chat answers each argument, the side against replies once, and a judge marks each point answered, partly answered or unanswered. Points left open are worth watching as reasons to
            sell.
          </p>
          {b.status === "published" ? (
            <Fold summary={debates.length > 0 ? "Run another debate" : "Run a debate"}>
              <div className="flex flex-col gap-5">
                <DebateInstructionsForm bearCaseId={b.id} />
                <DebateImportForm bearCaseId={b.id} />
              </div>
            </Fold>
          ) : (
            <p className="text-[0.9375rem]">Accept the case against to run the rounds on it.</p>
          )}
        </div>
      </Section>

      {b.status === "draft" && (
        <WaitingCard id="publish" title="Accept the case against">
          <p className="text-[0.9375rem] text-muted">Once accepted it can no longer be changed. Orion then counts it when you record a buy.</p>
          <PublishBearCaseForm bearCaseId={b.id} />
          <form action={deleteBearCaseDraftAction}>
            <input type="hidden" name="bearCaseId" value={b.id} />
            <input type="hidden" name="securityId" value={b.securityId} />
            <button type="submit" className="min-h-11 text-sm text-muted underline hover:text-negative">
              Delete draft
            </button>
          </form>
        </WaitingCard>
      )}
      <p className="text-[0.84375rem] text-muted">Written in {b.producedBy}.</p>
    </article>
  );
}

const SEVERITY_STYLE: Record<BearCaseSeverity, string> = { thesis_breaking: "text-negative", major: "text-foreground", minor: "text-muted" };
const SEVERITY_FILL: Record<BearCaseSeverity, string> = { thesis_breaking: "bg-negative", major: "bg-foreground", minor: "bg-border-strong" };

/** One block per argument, worst first, so the weight of the case shows before reading it. */
function SeverityBar({ severities }: { severities: readonly BearCaseSeverity[] }) {
  const order: BearCaseSeverity[] = ["thesis_breaking", "major", "minor"];
  const counts = order.map((s) => ({ s, n: severities.filter((x) => x === s).length })).filter((c) => c.n > 0);
  return (
    <div>
      <div aria-hidden className="flex h-1.5 gap-1">
        {counts.flatMap(({ s, n }) => Array.from({ length: n }, (_, i) => <span key={s + i} className={`flex-1 rounded-full ${SEVERITY_FILL[s]}`} />))}
      </div>
      <p className="mt-1.5 text-[0.84375rem] text-muted">{counts.map(({ s, n }) => `${n} ${SEVERITY_WORDS[s]}`).join(", ")}</p>
    </div>
  );
}

const SEVERITY_WORDS: Record<BearCaseSeverity, string> = { thesis_breaking: "could end the case for it", major: "major", minor: "minor" };
