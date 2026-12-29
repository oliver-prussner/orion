import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import type { LinkDraft } from "@/core/db/repositories/link-drafts";
import { pricesRepository } from "@/core/db/repositories/prices";
import { dateInTimeZone, priceText } from "@/core/finance";
import { loadProposedScoresOf, type ProposedScores } from "@/core/research/proposed-scores";
import { orderByOpportunity } from "@/core/research/unfollowed";
import { byCompany, loadWaiting, waitingNames, waitingParts, type CompanyWaiting } from "@/core/research/waiting";
import { companyHref } from "@/lib/company-links";
import { Approval } from "@/lib/ui/approval";
import { Folded } from "@/lib/ui/folded";
import { Empty, PageTitle, Section, Unfolds } from "@/lib/ui/kit";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { OpenTopic } from "@/lib/ui/open-topic";
import { ClaimChecksWaiting } from "./claim-checks-waiting";
import { NewsCheckNote } from "./news-checks";
import { BEAR_WORDS, draftWorth, lastPrice, loadCases, ReadyCases, WorthPerShare } from "./ready-cases";
import { ScoreDraftsWaiting } from "./score-drafts-waiting";
import { AccountsToCheck, AccountsWaiting, checkDraft } from "./statements-waiting";
import { ThesisDraftsWaiting } from "./thesis-drafts";
import { acceptLinksAction, acceptWorkAction } from "./waiting-actions";

/** The one place for everything Claude prepared that counts only once ollie says yes. */
export function WaitingPage() {
  return (
    <section className="page">
      <PageTitle title="Waiting for you" back={{ href: "/research", label: "Companies" }}>
        What Claude prepared. Nothing here counts, or buys anything, until you press.
      </PageTitle>
      <Suspense fallback={<LoadingScreen parts={["heading", "story", "story"]} className="mt-6 flex flex-col gap-3" />}>
        <Content />
      </Suspense>
    </section>
  );
}

/** Up to this many companies each show in full; more fold to a row each. */
const WORK_OPEN = 3;

const LINK = "inline-flex min-h-11 items-center underline";

async function Content() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <p className="mt-6 card px-4 py-3 text-sm text-muted">{ctx.message}</p>;
  const { db, user } = ctx;
  const now = new Date();
  const today = dateInTimeZone(now, "Australia/Sydney");
  const waiting = await loadWaiting(db, user.id, now);
  if (waitingParts(waiting).length === 0) {
    return (
      <div className="mt-6">
        <Empty
          action={
            <Link href="/" className="tap font-semibold text-accent">
              Back to Today
            </Link>
          }
        >
          Nothing is waiting. Reports, valuations, scores and accounts Claude prepares for you appear here.
        </Empty>
      </div>
    );
  }
  const [names, closes, proposed, cases] = await Promise.all([
    waitingNames(db, waiting),
    pricesRepository(db).latestCloses([...waiting.work, ...waiting.scores].map((w) => w.securityId), today),
    loadProposedScoresOf(db, user.id, [...new Set(waiting.scores.map((s) => s.securityId))], today, { scoreDrafts: waiting.scores }),
    loadCases(db, user.id, waiting.cases, now),
  ]);
  const codes = new Map([...names].map(([id, n]) => [id, n.code]));
  const code = (id: string) => codes.get(id) ?? "Unknown security";
  const chance = (id: string) => proposed.get(id)?.opportunity?.total ?? null;
  const byChance = <T extends { readonly securityId: string }>(items: readonly T[]) => orderByOpportunity([...items].sort((a, b) => code(a.securityId).localeCompare(code(b.securityId))), (x) => chance(x.securityId));
  const rest = byCompany(waiting, codes, new Set(waiting.statements.filter((s) => checkDraft(s.body).file).map((s) => s.id)));
  const work = byChance(rest.companies);
  return (
    <div className="mt-6 flex flex-col gap-8">
      <OpenTopic />
      {cases.length > 0 && <ReadyCases cases={cases} />}
      {work.length > 0 && (
        <Section title="Company by company" id="company-work">
          {work.length > WORK_OPEN && <p className="mb-2.5 text-sm text-muted">Best score first. Open a company to read what Claude prepared and accept all of it with one press.</p>}
          <ul className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2" aria-labelledby="company-work">
            {work.map((w) => {
              const close = closes.get(w.securityId);
              const total = chance(w.securityId);
              return (
                <li key={w.securityId}>
                  <details className="group/topic card" open={work.length <= WORK_OPEN}>
                    <summary className="flex min-h-11 items-center gap-3 px-4 py-3 text-[0.9375rem] leading-snug">
                      <span className="min-w-0 flex-1">
                        <h3 id={`company-${w.securityId}`} className="scroll-mt-6 font-semibold">
                          {names.get(w.securityId)?.name ?? code(w.securityId)}
                        </h3>
                        <span className="mt-0.5 block text-[0.84375rem] text-muted">
                          {w.valuation ? `Likely worth ${draftWorth(w.valuation.inputs).base}${close ? `, price ${priceText(close.close, close.currency)}` : ""}` : code(w.securityId)}
                        </span>
                      </span>
                      {total && (
                        <span className="shrink-0 text-right">
                          <span className="figure block font-semibold">{total.toFixed(0)}</span>
                          <span className="mt-0.5 block text-[0.84375rem] text-muted">Draft score</span>
                        </span>
                      )}
                      <Unfolds />
                    </summary>
                    <div className="border-t border-border *:border-0 *:bg-transparent">
                      <Work work={w} code={code(w.securityId)} name={names.get(w.securityId)?.name ?? code(w.securityId)} price={lastPrice(close, today)} scores={proposed.get(w.securityId)} />
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        </Section>
      )}
      {rest.statements.length > 0 && (
        <Section title="Company accounts" id="accounts">
          <AccountsWaiting drafts={rest.statements} folded />
        </Section>
      )}
      {waiting.theses.length > 0 && (
        <Section title="Your reasons for owning">
          <ThesisDraftsWaiting drafts={waiting.theses} labels={codes} />
        </Section>
      )}
      {rest.scores.length > 0 && (
        <Section title="Scores">
          <ScoreDraftsWaiting drafts={byChance(rest.scores)} names={names} proposed={proposed} />
        </Section>
      )}
      {waiting.claims.length > 0 && (
        <Section title="Research claims">
          <ClaimChecksWaiting checks={waiting.claims} labels={codes} />
        </Section>
      )}
      {waiting.links.length > 0 && (
        <Section title="Links between companies" id="company-links">
          <LinksWaiting drafts={waiting.links} code={code} />
        </Section>
      )}
      {waiting.news.length > 0 && (
        <Section title="News that may change nothing" id="news-notes">
          <ul className="card divide-y divide-border px-4" aria-labelledby="news-notes">
            {waiting.news.map((c) => (
              <li key={c.id} className="pt-1">
                <Link href={companyHref(c.securityId)} className={`${LINK} font-semibold`}>
                  {names.get(c.securityId)?.name ?? code(c.securityId)}
                </Link>
                <NewsCheckNote id={c.id} code={code(c.securityId)} note={c.note} sourceUrl={c.sourceUrl} coversThrough={c.coversThrough} />
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

/** Everything waiting for one company, accepted together with one press (D-131). A newer report shows, and is saved with, what changed since the one ollie accepted (D-125). */
function Work({ work: { securityId, statements, report, valuation, bearCase, quality, opportunity }, code, name, price, scores }: { work: CompanyWaiting; code: string; name: string; price: string | null; scores: ProposedScores | undefined }) {
  const scored = [opportunity, quality].filter((s) => s !== null);
  const n = statements.length + [report, valuation, bearCase].filter(Boolean).length + scored.length;
  const parts = [statements.length > 0 && "accounts", report && (report.first ? "report" : "newer report"), valuation && "valuation", bearCase && "case against it", scored.length > 0 && (scored.length === 1 ? "score" : `${scored.length} scores`)].filter((p) => typeof p === "string");
  const what = new Intl.ListFormat("en-GB").format(parts);
  return (
    <Approval
      tag="Decide"
      title={what.charAt(0).toUpperCase() + what.slice(1)}
      label={n === 1 ? "Accept as mine" : `Accept ${n === 2 ? "both" : `all ${n}`} as mine`}
      doneLabel="Accepted"
      doneText={`${name}: ${what} accepted.`}
      action={acceptWorkAction}
      fields={{ securityId, statements: statements.map((s) => s.id), ...(quality && { qualityScore: quality.id }), ...(opportunity && { opportunityScore: opportunity.id }), ...(report && { research: report.versionId }), ...(valuation && { valuation: valuation.id }), ...(bearCase && { bearCase: bearCase.id }) }}
    >
      <p className="text-[0.84375rem] text-muted">{code}</p>
      {valuation && (
        <div className="w-full">
          <WorthPerShare value={draftWorth(valuation.inputs)} price={price} />
        </div>
      )}
      {report && <p className="leading-relaxed">{report.summary}</p>}
      {report?.changes && !report.summary.includes(report.changes) && (
        <details className="w-full">
          <summary className="flex min-h-11 items-center font-semibold">What changed since the report you accepted</summary>
          <p className="leading-relaxed whitespace-pre-line">{report.changes}</p>
        </details>
      )}
      {bearCase && (
        <details className="w-full" open={n === 1}>
          <summary className="flex min-h-11 items-center font-semibold">The case against it ({BEAR_WORDS[bearCase.verdict]})</summary>
          <p className="leading-relaxed">{bearCase.summary}</p>
        </details>
      )}
      {scored.length > 0 && (
        <dl aria-label="Draft scores" className="w-full divide-y divide-border border-y border-border">
          {scored.map(({ kind }) => (
            <div key={kind} className="flex items-baseline justify-between gap-4 py-2.5">
              <dt>{kind === "quality" ? "How good the business is" : "Whether now is a good time to buy"}</dt>
              <dd className="shrink-0 font-semibold">{scores?.[kind]?.total ? <span className="figure">{scores[kind].total.toFixed(0)} of 100</span> : "Too little evidence"}</dd>
            </div>
          ))}
        </dl>
      )}
      {scored.length > 0 && report && !report.first && <p className="text-[0.84375rem] text-muted">Worked out without the newer report, so accepting it can move them a little.</p>}
      {statements.map((s) => (
        <details key={s.id} className="w-full">
          <summary className="flex min-h-11 items-center font-semibold">Accounts copied from its report ({s.periods.join(", ")})</summary>
          <AccountsToCheck draft={s} file={checkDraft(s.body).file!} folded={false} />
        </details>
      ))}
      <p className="flex flex-wrap gap-x-5 font-medium">
        {report && (
          <Link href={`/research/${report.versionId}`} className={LINK}>
            Report
          </Link>
        )}
        {valuation && (
          <Link href={`/valuation?security=${securityId}&draft=${valuation.id}`} className={LINK}>
            Valuation
          </Link>
        )}
        {bearCase && (
          <Link href={`/research/bear-case/${bearCase.id}`} className={LINK}>
            Case against
          </Link>
        )}
        {scored.length > 0 && (
          <Link href={companyHref(securityId, "scores")} className={LINK}>
            Scores and reasons
          </Link>
        )}
      </p>
    </Approval>
  );
}

/** Suppliers, customers, themes and the like that Claude found for companies. */
function LinksWaiting({ drafts, code }: { drafts: readonly LinkDraft[]; code: (id: string) => string }) {
  const n = drafts.length;
  return (
    <Approval
      tag="Decide"
      title={n === 1 ? "One proposed link" : `${n} proposed links`}
      label={n === 1 ? "Add it" : `Add all ${n}`}
      doneLabel="Added"
      doneText={n === 1 ? "Link added." : `${n} links added.`}
      action={acceptLinksAction}
      fields={{ draftId: drafts.map((d) => d.id) }}
    >
      <p className="text-muted">Who supplies, buys from or depends on what. To discard one, open the company.</p>
      <Folded
        label="Proposed links"
        shown={6}
        inCard
        items={drafts.map((d) => (
          <li key={d.id} className="py-2.5">
            <Link href={companyHref(d.securityId, "relationships")} className="font-semibold underline">
              {code(d.securityId)}
            </Link>{" "}
            {d.words} {d.otherLabel}
            {d.source && (
              <>
                {". "}
                <a href={d.source.url} className="text-muted underline" rel="noreferrer" target="_blank">
                  {d.source.title}
                </a>
              </>
            )}
          </li>
        ))}
      />
    </Approval>
  );
}
