import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import type { LinkDraft } from "@/core/db/repositories/link-drafts";
import { pricesRepository } from "@/core/db/repositories/prices";
import { dateInTimeZone, priceText } from "@/core/finance";
import { loadProposedScoresOf } from "@/core/research/proposed-scores";
import { orderByOpportunity } from "@/core/research/unfollowed";
import { loadWaiting, waitingNames, waitingParts, type CompanyWork } from "@/core/research/waiting";
import { companyHref } from "@/lib/company-links";
import { Approval } from "@/lib/ui/approval";
import { Folded } from "@/lib/ui/folded";
import { Empty, PageTitle, Section, Tag, Unfolds } from "@/lib/ui/kit";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { OpenTopic } from "@/lib/ui/open-topic";
import { ClaimChecksWaiting } from "./claim-checks-waiting";
import { NewsCheckNote } from "./news-checks";
import { BEAR_WORDS, draftWorth, lastPrice, loadCases, ReadyCases, WorthPerShare } from "./ready-cases";
import { ScoreDraftsWaiting } from "./score-drafts-waiting";
import { AccountsWaiting } from "./statements-waiting";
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
    pricesRepository(db).latestCloses(waiting.work.map((w) => w.securityId), today),
    loadProposedScoresOf(db, user.id, [...new Set(waiting.scores.map((s) => s.securityId))], today, { scoreDrafts: waiting.scores }),
    loadCases(db, user.id, waiting.cases, now),
  ]);
  const codes = new Map([...names].map(([id, n]) => [id, n.code]));
  const code = (id: string) => codes.get(id) ?? "Unknown security";
  const chance = (id: string) => proposed.get(id)?.opportunity?.total ?? null;
  const byChance = <T extends { readonly securityId: string }>(items: readonly T[]) => orderByOpportunity([...items].sort((a, b) => code(a.securityId).localeCompare(code(b.securityId))), (x) => chance(x.securityId));
  const work = byChance(waiting.work);
  return (
    <div className="mt-6 flex flex-col gap-8">
      <OpenTopic />
      {cases.length > 0 && <ReadyCases cases={cases} />}
      {waiting.statements.length > 0 && (
        <Section title="Company accounts" id="accounts">
          <AccountsWaiting drafts={waiting.statements} folded />
        </Section>
      )}
      {work.length > 0 && (
        <Section title="Research and valuations" id="company-work">
          {work.length > WORK_OPEN && <p className="mb-2.5 text-sm text-muted">Best score first. Open a company to read it and accept it.</p>}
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
                      <Work work={w} code={code(w.securityId)} name={names.get(w.securityId)?.name ?? code(w.securityId)} price={lastPrice(close, today)} />
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        </Section>
      )}
      {waiting.theses.length > 0 && (
        <Section title="Your reasons for owning">
          <ThesisDraftsWaiting drafts={waiting.theses} labels={codes} />
        </Section>
      )}
      {waiting.scores.length > 0 && (
        <Section title="Scores">
          <ScoreDraftsWaiting drafts={byChance(waiting.scores)} names={names} proposed={proposed} />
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

/** One company's report, valuation and case against, accepted together with one press. A newer report on a company whose research is published is read and published on its own page, because it must say what changed (D-071). */
function Work({ work: { securityId, report, valuation, bearCase }, code, name, price }: { work: CompanyWork; code: string; name: string; price: string | null }) {
  const update = report && !report.first ? report : null;
  const first = report?.first ? report : null;
  const parts = [first && "report", valuation && "valuation", bearCase && "case against it"].filter((p) => p !== null);
  const newer = update && (
    <Link href={`/research/${update.versionId}`} className={`${LINK} font-semibold`}>
      Read and accept the newer report
    </Link>
  );
  if (parts.length === 0) {
    return (
      <div className="card flex flex-col items-start gap-2.5 p-4 text-[0.9375rem]">
        <Tag tone="attention">Read</Tag>
        <h4 className="text-[1.0625rem] leading-snug font-semibold">A newer report</h4>
        <p className="text-[0.84375rem] text-muted">{code}</p>
        <p className="leading-relaxed">{update?.summary}</p>
        {newer}
      </div>
    );
  }
  const what = new Intl.ListFormat("en-GB").format(parts);
  return (
    <Approval
      tag="Decide"
      title={what.charAt(0).toUpperCase() + what.slice(1)}
      label={parts.length === 1 ? "Accept as mine" : `Accept ${parts.length === 2 ? "both" : `all ${parts.length}`} as mine`}
      doneLabel="Accepted"
      doneText={`${name}: ${what} accepted.`}
      action={acceptWorkAction}
      fields={{ securityId, ...(first && { research: first.versionId }), ...(valuation && { valuation: valuation.id }), ...(bearCase && { bearCase: bearCase.id }) }}
    >
      <p className="text-[0.84375rem] text-muted">{code}</p>
      {valuation && (
        <div className="w-full">
          <WorthPerShare value={draftWorth(valuation.inputs)} price={price} />
        </div>
      )}
      {first && <p className="leading-relaxed">{first.summary}</p>}
      {bearCase && (
        <details className="w-full" open={parts.length === 1}>
          <summary className="flex min-h-11 items-center font-semibold">The case against it ({BEAR_WORDS[bearCase.verdict]})</summary>
          <p className="leading-relaxed">{bearCase.summary}</p>
        </details>
      )}
      <p className="flex flex-wrap gap-x-5 font-medium">
        {first && (
          <Link href={`/research/${first.versionId}`} className={LINK}>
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
      </p>
      {newer}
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
