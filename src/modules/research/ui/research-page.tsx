import { companyHref } from "@/lib/company-links";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { researchRepository, type ReportListItem } from "@/core/db/repositories/research";
import { pricesRepository, type StoredClose } from "@/core/db/repositories/prices";
import { valuationsRepository, type LatestIntrinsicValue } from "@/core/db/repositories/valuations";
import { dateInTimeZone, priceText, toDecimal } from "@/core/finance";
import { shortDate } from "@/lib/ui/dates";
import { Approval } from "@/lib/ui/approval";
import { CompanyGlide } from "@/lib/ui/company-glide";
import { Empty, Fold, Halves, LinkRow, List, PageTitle, Section, Topic, Topics } from "@/lib/ui/kit";
import { orderByOpportunity, standingWords } from "../services/company-overview";
import { loadStaleResearch } from "@/core/research/staleness-load";
import type { StaleItem } from "@/core/research/staleness";
import { ChecklistSection } from "./checklist-section";
import { ImportForm } from "./import-form";
import { TemplateForm } from "./template-form";
import { requireUserDb } from "@/core/auth/require-user-db";
import { scoreRunsRepository, type ScoreRun } from "@/core/db/repositories/score-runs";
import { thesisDraftsRepository } from "@/core/db/repositories/thesis-drafts";
import { scoreDraftsRepository, type ScoreDraft } from "@/core/db/repositories/score-drafts";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { saveAllScoreDraftsAction } from "./score-actions";
import { newsChecksRepository, type NewsCheck } from "@/core/db/repositories/news-checks";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { NewsCheckNote } from "./news-checks";
import { evidenceChecksRepository } from "@/core/db/repositories/evidence-checks";
import { ClaimChecksWaiting } from "./claim-checks-waiting";
import { SavedTheses, ThesisDraftsWaiting } from "./thesis-drafts";

export function ResearchPage() {
  return (
    <section className="page">
      <PageTitle title="Companies">Every company you have researched, best chance first.</PageTitle>
      <form action="/research/search" role="search" aria-label="Find a company" className="mt-4 flex items-end gap-3">
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
          Find a company by code or name
          <input name="q" type="search" maxLength={60} placeholder="e.g. BHP" className="w-full rounded border border-border bg-transparent px-2 py-1.5" />
        </label>
        <button type="submit" className="rounded border border-border px-3 py-1.5 text-sm">
          Search
        </button>
      </form>
      {/* The rest waits with the list: shown first, it would jump when the list turned out shorter than its loading shape. */}
      <Suspense fallback={<LoadingScreen parts={[10]} className="mt-6" />}>
        <Halves>
          <ResearchContent />
          <>
            <AddResearch />
            <Section title="More about companies">
              <List label="More about companies">
                <LinkRow opens href="/research/discover" title="Discover" detail="Companies Orion found, and screens you can set" />
                <LinkRow opens href="/research/scorecard" title="How good are Orion's calls?" detail="How past predictions turned out" />
                <LinkRow opens href="/research/sources" title="Which sources have been right" detail="Publishers and commentators, against what happened" />
                <LinkRow opens href="/research/proof-gate" title="Is Orion worth paying for?" detail="The checks it has to pass first" />
              </List>
            </Section>
          </>
        </Halves>
      </Suspense>
    </section>
  );
}

function AddResearch() {
  return (
    <Section title="Add research">
      <div className="flex flex-col gap-3">
        <Fold summary="Make instructions for Claude">
          <p className="mb-3 text-sm text-muted">Paste these into a Claude chat to have a company researched, at no extra cost. They hold Orion&apos;s template and evidence rules, plus your own checklist.</p>
          <TemplateForm />
        </Fold>
        <Fold summary="Import a research file">
          <p className="mb-3 text-sm text-muted">Orion checks every section, claim and source. It stays a draft until you publish it.</p>
          <ImportForm />
        </Fold>
        <Fold summary="Your research checklist">
          <Suspense>
            <Checklist />
          </Suspense>
        </Fold>
      </div>
      <p className="mt-3 px-1 text-sm text-muted">
        No financial statements for an ASX company?{" "}
        <Link href="/research/statements" className="underline">
          Import them from its annual report
        </Link>
        .
      </p>
    </Section>
  );
}

async function Checklist() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  return <ChecklistSection db={ctx.db} userId={ctx.user.id} />;
}

/** How long the page keeps showing scores and theses saved from proposals. */
const SAVED_SHOWN_MS = 7 * 24 * 3600 * 1000;

async function ResearchContent() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const scoreDraftsRepo = scoreDraftsRepository(db, user.id);
  const thesisDraftsRepo = thesisDraftsRepository(db, user.id);
  const lately = new Date(new Date().getTime() - SAVED_SHOWN_MS);
  const [reports, stale, scoreDrafts, savedDrafts, thesisDrafts, savedTheses, newsChecks, claimChecks] = await Promise.all([
    researchRepository(db, user.id).listReports(),
    loadStaleResearch(db, user.id, today),
    scoreDraftsRepo.pending(),
    scoreDraftsRepo.usedSince(lately),
    thesisDraftsRepo.pending(),
    thesisDraftsRepo.savedSince(lately),
    newsChecksRepository(db, user.id).pending(),
    evidenceChecksRepository(db, user.id).waitingClaimChecks(),
  ]);
  const [draftLabels, scores] = await Promise.all([
    securityMasterRepository(db).findByIdsWithExchange([...new Set([...scoreDrafts, ...savedDrafts, ...thesisDrafts, ...savedTheses, ...claimChecks].map((d) => d.securityId))]),
    scoreRunsRepository(db, user.id).latestBySecurity([...new Set(savedDrafts.map((d) => d.securityId))]),
  ]);
  const ids = reports.map((r) => r.security.id);
  const [closes, values, allScores] = await Promise.all([
    pricesRepository(db).latestCloses(ids),
    valuationsRepository(db, user.id).latestIntrinsicValues(ids),
    scoreRunsRepository(db, user.id).latestBySecurity(ids),
  ]);
  const staleIds = new Set(stale.map((s) => s.securityId));
  const companies = orderByOpportunity(reports, (r) => allScores.get(r.security.id)?.opportunity?.total ?? null);
  const labels = new Map([...draftLabels].map(([id, s]) => [id, `${s.exchangeCode}:${s.ticker}`]));

  return (
    <div className="flex flex-col gap-7">
      {(thesisDrafts.length > 0 || scoreDrafts.length > 0 || claimChecks.length > 0) && (
        <Section title="Waiting for you">
          <div className="flex flex-col gap-3">
            {thesisDrafts.length > 0 && <ThesisDraftsWaiting drafts={thesisDrafts} labels={labels} />}
            {scoreDrafts.length > 0 && <ScoreDraftsWaiting drafts={scoreDrafts} labels={labels} />}
            {claimChecks.length > 0 && <ClaimChecksWaiting checks={claimChecks} labels={labels} />}
          </div>
        </Section>
      )}
      <Section title="Your companies">
        {companies.length === 0 ? (
          <Empty>No research yet. Ask Claude to research a company and it appears here for you to read, or import a file below.</Empty>
        ) : (
          <List label="Your companies">
            {companies.map((r) => (
              <Company key={r.report.id} item={r} today={today} close={closes.get(r.security.id)} value={values.get(r.security.id)} scores={allScores.get(r.security.id)} stale={staleIds.has(r.security.id)} />
            ))}
          </List>
        )}
      </Section>
      {(savedTheses.length > 0 || savedDrafts.length > 0) && (
        <Section title="Saved this week">
          <Topics>
            <SavedTheses drafts={savedTheses} labels={labels} />
            <SavedScores drafts={savedDrafts} labels={labels} scores={scores} />
          </Topics>
        </Section>
      )}
      <StaleQueue items={stale} today={today} checks={new Map(newsChecks.map((c) => [c.securityId, c]))} />
    </div>
  );
}

/** What still needs reading on a company, or nothing when the research is up to date. */
function statusOf(versions: ReportListItem["versions"], today: string, stale: boolean): { text: string; waiting: boolean } | null {
  const published = versions.find((v) => v.status === "published");
  if (versions[0]?.status === "draft") return { text: published ? "A newer report is waiting for you" : "The report is waiting for you to read", waiting: true };
  if (published?.reviewDueOn && published.reviewDueOn <= today) return { text: "Due for another look", waiting: false };
  return stale ? { text: "Changed since the research", waiting: false } : null;
}

function Company({
  item: { security, versions },
  today,
  close,
  value,
  scores,
  stale,
}: {
  item: ReportListItem;
  today: string;
  close: StoredClose | undefined;
  value: LatestIntrinsicValue | undefined;
  scores: { quality?: ScoreRun; opportunity?: ScoreRun } | undefined;
  stale: boolean;
}) {
  const price = close && toDecimal(close.close);
  const status = statusOf(versions, today, stale);
  const facts = [
    security.ticker,
    scores?.quality?.total && `quality ${scores.quality.total.toFixed(0)}`,
    scores?.opportunity?.total && `opportunity ${scores.opportunity.total.toFixed(0)}`,
    !scores?.quality && !scores?.opportunity && "not scored yet",
  ].filter(Boolean);
  const standing = price && value ? (value.currency === close.currency ? standingWords(price, { low: value.low, base: value.valuePerShare, high: value.high }) : `Valued in ${value.currency}`) : "Not valued yet";
  return (
    <LinkRow
      href={companyHref(security.id)}
      title={<CompanyGlide id={security.id} part="name" text={security.name} />}
      detail={
        <>
          {facts.join(" · ")}
          {status && <span className={`block font-semibold ${status.waiting ? "text-attention" : "text-foreground"}`}>{status.text}</span>}
        </>
      }
      right={price ? <CompanyGlide id={security.id} part="price" text={priceText(price, close.currency)} className="figure" /> : "No price yet"}
      rightDetail={value ? standing : "Not valued yet"}
    />
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="mt-6 card px-4 py-3 text-sm text-muted">{children}</p>;
}

function CheckedNews({ check: c, code }: { check: NewsCheck | undefined; code: string }) {
  return c ? <NewsCheckNote key={c.id} id={c.id} code={code} note={c.note} sourceUrl={c.sourceUrl} coversThrough={c.coversThrough} /> : null;
}

/** Held and watched companies whose work predates results, a big announcement or a 10% move. */
function StaleQueue({ items, today, checks }: { items: readonly StaleItem[]; today: string; checks: ReadonlyMap<string, NewsCheck> }) {
  if (items.length === 0) return null;
  return (
    <Section title="Changed since the research" id="needs-re-research">
      <p className="mb-2.5 text-sm text-muted">New results, big news or a price move of 10% or more. Claude redoes the work{items.some((s) => checks.has(s.securityId)) ? ", unless you agree below that the news changes nothing." : "; nothing here needs you."}</p>
      <List label="Changed since the research">
        {items.map((s) => {
          const latest = s.triggers[0];
          return (
            <LinkRow
              key={s.securityId}
              href={companyHref(s.securityId)}
              title={s.name}
              below={<CheckedNews check={checks.get(s.securityId)} code={s.code} />}
              detail={
                <>
                  {s.code} · {s.held ? "you own it" : "on your watchlist"}
                  {latest && (
                    <span className="block">
                      {shortDate(latest.on, today)}: {latest.text}
                      {s.triggers.length > 1 && `, and ${s.triggers.length - 1} more`}
                    </span>
                  )}
                </>
              }
            />
          );
        })}
      </List>
    </Section>
  );
}

/** Scores Claude proposed, by company, with one button to save them all as ollie's own. */
function ScoreDraftsWaiting({ drafts, labels }: { drafts: readonly ScoreDraft[]; labels: ReadonlyMap<string, string> }) {
  const n = drafts.length;
  const companies = [...new Set(drafts.map((d) => d.securityId))].map((id) => ({ id, label: labels.get(id) ?? "Unknown security", kinds: [...new Set(drafts.filter((d) => d.securityId === id).map((d) => d.kind))].sort().reverse() }));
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
        <ul className="w-full divide-y divide-border border-y border-border" aria-label="Score proposals">
          {companies.map((c) => (
            <li key={c.id}>
              <Link href={companyHref(c.id, "scores")} className="flex min-h-11 items-center justify-between gap-3">
                <span className="font-semibold">{c.label}</span>
                <span className="text-muted">{c.kinds.join(" and ")}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Approval>
    </div>
  );
}

/** The scores saved from proposals in the last week, so pressing Save all shows what it did. */
function SavedScores({ drafts, labels, scores }: { drafts: readonly ScoreDraft[]; labels: ReadonlyMap<string, string>; scores: ReadonlyMap<string, { quality?: ScoreRun; opportunity?: ScoreRun }> }) {
  if (drafts.length === 0) return null;
  const rows = [...new Set(drafts.map((d) => d.securityId))].map((id) => ({ id, label: labels.get(id) ?? "Unknown security", ...scores.get(id) })).sort((a, b) => a.label.localeCompare(b.label));
  const text = (run: ScoreRun | undefined) => (!run ? "not scored" : run.total === null ? "not enough evidence yet" : `${run.total.toFixed(1)} of 100`);
  return (
    <Topic id="saved-scores" title="Your scores" answer={`${rows.length} ${rows.length === 1 ? "company" : "companies"} scored`}>
      <ul aria-label="Scores you saved this week" className="divide-y divide-border">
        {rows.map((r) => (
          <LinkRow key={r.id} href={companyHref(r.id, "scores")} title={r.label} detail={`Opportunity: ${text(r.opportunity)}. Business quality: ${text(r.quality)}`} />
        ))}
      </ul>
    </Topic>
  );
}
