import { searchKeys } from "@/lib/ui/code-keys";
import { companyHref } from "@/lib/company-links";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { shownScore } from "@/core/research/opportunity-ranking";
import { researchRepository, type ReportListItem } from "@/core/db/repositories/research";
import { pricesRepository, type StoredClose } from "@/core/db/repositories/prices";
import { valuationsRepository, type LatestIntrinsicValue } from "@/core/db/repositories/valuations";
import { dateInTimeZone, priceText, toDecimal } from "@/core/finance";
import { savedDay, shortDate } from "@/lib/ui/dates";
import { CompanyGlide } from "@/lib/ui/company-glide";
import { Empty, Fold, Halves, LinkRow, List, PageTitle, Section, Tag, Topic, Topics } from "@/lib/ui/kit";
import { standingWords } from "../services/company-overview";
import { loadStaleResearch } from "@/core/research/staleness-load";
import type { StaleItem } from "@/core/research/staleness";
import { loadUnfollowed, newestFirst, orderByOpportunity, type UnfollowedCompany } from "@/core/research/unfollowed";
import { ChecklistSection } from "./checklist-section";
import { ImportForm } from "./import-form";
import { TemplateForm } from "./template-form";
import { requireUserDb } from "@/core/auth/require-user-db";
import { scoreRunsRepository, type ScoreRun } from "@/core/db/repositories/score-runs";
import { thesisDraftsRepository } from "@/core/db/repositories/thesis-drafts";
import { scoreDraftsRepository, type ScoreDraft } from "@/core/db/repositories/score-drafts";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { newsChecksRepository, type NewsCheck } from "@/core/db/repositories/news-checks";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { NewsCheckNote } from "./news-checks";
import { loadWaiting, sentence, waitingParts } from "@/core/research/waiting";
import { SavedTheses } from "./thesis-drafts";

export function ResearchPage() {
  return (
    <section className="page">
      <PageTitle title="Companies">Every company you have researched, best chance first.</PageTitle>
      <form action="/research/search" role="search" aria-label="Find a company" className="mt-4 flex items-end gap-3">
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
          Find a company by code or name
          <input name="q" {...searchKeys} type="search" maxLength={60} placeholder="e.g. BHP" className="w-full rounded border border-border bg-transparent px-2 py-1.5" />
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
          <p className="mb-3 text-sm text-muted">Orion checks every section, claim and source. It stays a draft until you accept it.</p>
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
  const now = new Date();
  const today = dateInTimeZone(now, "Australia/Sydney");
  const lately = new Date(now.getTime() - SAVED_SHOWN_MS);
  const reading = researchRepository(db, user.id).listReports();
  const [reports, stale, savedDrafts, savedTheses, newsChecks, waiting, { companies: unfollowed, followed }] = await Promise.all([
    reading,
    loadStaleResearch(db, user.id, today),
    scoreDraftsRepository(db, user.id).usedSince(lately),
    thesisDraftsRepository(db, user.id).savedSince(lately),
    newsChecksRepository(db, user.id).pending(),
    loadWaiting(db, user.id, now, { reports: reading }),
    loadUnfollowed(db, user.id, today, reading),
  ]);
  const [draftLabels, scores] = await Promise.all([
    securityMasterRepository(db).findByIdsWithExchange([...new Set([...savedDrafts, ...savedTheses].map((d) => d.securityId))]),
    scoreRunsRepository(db, user.id).latestBySecurity([...new Set(savedDrafts.map((d) => d.securityId))]),
  ]);
  const ids = reports.map((r) => r.security.id);
  const [closes, values, allScores] = await Promise.all([
    pricesRepository(db).latestCloses(ids),
    valuationsRepository(db, user.id).latestIntrinsicValues(ids),
    scoreRunsRepository(db, user.id).latestBySecurity(ids),
  ]);
  const parts = waitingParts(waiting);
  const staleIds = new Set(stale.map((s) => s.securityId));
  const listed = new Set(unfollowed.map((c) => c.id));
  const companies = orderByOpportunity(reports.filter((r) => followed.has(r.security.id) || !listed.has(r.security.id)), (r) => shownScore(allScores.get(r.security.id)?.opportunity));
  const labels = new Map([...draftLabels].map(([id, s]) => [id, `${s.exchangeCode}:${s.ticker}`]));

  return (
    <div className="flex flex-col gap-7">
      {parts.length > 0 && (
        <List label="Waiting for you">
          <LinkRow href="/research/waiting" tag={<Tag tone="attention">Decide</Tag>} title="Waiting for you" detail={sentence(parts)} opens />
        </List>
      )}
      {unfollowed.length > 0 && <Unfollowed companies={newestFirst(unfollowed)} today={today} />}
      <Section title="Your companies">
        {companies.length === 0 ? (
          <Empty>{unfollowed.length > 0 ? "No research yet on a company you own or watch." : "No research yet."} Ask Claude to research a company and it appears here for you to read, or import a file below.</Empty>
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

/** How many show before "Show the rest". */
const UNFOLLOWED_SHOWN = 8;

function UnfollowedRow({ company: c, today }: { company: UnfollowedCompany; today: string }) {
  return (
    <LinkRow
      href={companyHref(c.id)}
      title={<CompanyGlide id={c.id} part="name" text={c.name} />}
      detail={`${c.code} · ${c.sector ?? "sector not known yet"} · ${shortDate(savedDay(c.researchedAt), today).replaceAll(" ", "\u00a0")}`}
      right={c.score?.total ? c.score.total.toFixed(0) : c.score ? "Too early to score" : "Not scored yet"}
      rightDetail={c.score?.total ? (c.score.draft ? "Draft score" : "Orion score") : c.score ? "More evidence needed" : c.hasReport ? "Report ready" : "Being researched"}
    />
  );
}

/** Companies Claude worked on that ollie neither owns nor watches, newest research first. */
function Unfollowed({ companies, today }: { companies: readonly UnfollowedCompany[]; today: string }) {
  const rest = companies.slice(UNFOLLOWED_SHOWN);
  return (
    <Section title="Not on your watchlist" id="not-on-your-watchlist">
      <p className="mb-2.5 text-sm text-muted">
        Claude researched these, and you don&apos;t own or watch them. Newest first. Scores are out of 100 for how good a buy each looks now.{companies.some((c) => c.score?.draft) && " A draft score counts once you accept it."}
      </p>
      <List label="Not on your watchlist">
        {companies.slice(0, UNFOLLOWED_SHOWN).map((c) => (
          <UnfollowedRow key={c.id} company={c} today={today} />
        ))}
      </List>
      {rest.length > 0 && (
        <div className="mt-3">
          <Fold summary={`Show ${rest.length} more`}>
            <ul aria-label="More companies not on your watchlist" className="divide-y divide-border">
              {rest.map((c) => (
                <UnfollowedRow key={c.id} company={c} today={today} />
              ))}
            </ul>
          </Fold>
        </div>
      )}
    </Section>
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
    scores?.opportunity?.total && `opportunity ${shownScore(scores.opportunity)!.toFixed(0)}`,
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

/** Companies whose work predates results, a big announcement or a 10% move. */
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
                  {s.code} · {s.held ? "you own it" : s.watched ? "on your watchlist" : "not on your watchlist"}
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

/** The scores saved from proposals in the last week, so pressing Save all shows what it did. */
function SavedScores({ drafts, labels, scores }: { drafts: readonly ScoreDraft[]; labels: ReadonlyMap<string, string>; scores: ReadonlyMap<string, { quality?: ScoreRun; opportunity?: ScoreRun }> }) {
  if (drafts.length === 0) return null;
  const rows = [...new Set(drafts.map((d) => d.securityId))].map((id) => ({ id, label: labels.get(id) ?? "Unknown security", ...scores.get(id) })).sort((a, b) => a.label.localeCompare(b.label));
  const text = (run: ScoreRun | undefined) => (!run ? "not scored" : run.total === null ? "not enough evidence yet" : `${shownScore(run)!.toFixed(1)} of 100`);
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
