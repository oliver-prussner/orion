import { OpenTopic } from "@/lib/ui/open-topic";
import { companyHref } from "@/lib/company-links";
import { CompanyGlide } from "@/lib/ui/company-glide";
import { Folded } from "@/lib/ui/folded";
import { LinkRow, List, PageTitle, Section, Unfolds } from "@/lib/ui/kit";
import Link from "next/link";
import { findPlaybook } from "@/core/research/playbooks";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { z } from "zod";
import { evidenceChecksRepository, type ClaimCheckRow, type ClaimOutcomeRow, type ClaimVerdict, type SourceCheckRow } from "@/core/db/repositories/evidence-checks";
import { ClaimList } from "./claim-list";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { researchRepository, type VersionView } from "@/core/db/repositories/research";
import { databaseConfigured } from "@/core/db/server";
import { dateInTimeZone, plainDate } from "@/core/finance";
import { claimCheckSummary, evidenceStatus, type EvidenceStatus } from "@/core/research/evidence-status";
import { ASSESSMENT_DIMENSIONS, ResearchFigureSchema } from "@/core/research/report-file";
import { auditFigures, type FigureAudit } from "@/core/research/figure-audit";
import { changesSinceAccepted, proposedChange } from "@/core/research/proposed-change";
import { DEFAULT_REVIEW_INTERVAL_MONTHS, defaultReviewDate, reportingRhythm, type ReviewDate } from "@/core/research/review";
import { deleteDraftAction } from "./actions";
import { checkSourcesAction } from "./evidence-actions";
import { Facts, fullDate, Jumps, PartsBar, ReadingSkeleton, WaitingCard, WaitingLink } from "./reading";
import { PublishForm } from "./publish-form";
import { RefreshForm } from "./refresh-form";
import { AnalystSection } from "./analyst-section";
import { catalystsRepository } from "@/core/db/repositories/catalysts";
import { AnalystFieldsSchema } from "@/core/research/analyst-fields";
import { ResearchText } from "./research-text";
import { requireUserDb } from "@/core/auth/require-user-db";
import { savedDay } from "@/lib/ui/dates";

const Assessment = z.object({
  ratings: z.array(z.object({ dimension: z.string(), view: z.string(), uncertainty: z.string(), reasoning: z.string() })),
  conclusion: z.string(),
});

export function ResearchVersionPage({ params }: { params: Promise<{ versionId: string }> }) {
  return (
    <section className="page">
      <Suspense fallback={<ReadingSkeleton />}>
        <VersionContent params={params} />
      </Suspense>
    </section>
  );
}

async function VersionContent({ params }: { params: Promise<{ versionId: string }> }) {
  await connection();
  const { versionId } = await params;
  if (!databaseConfigured() || !z.uuid().safeParse(versionId).success) notFound();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <p className="text-sm text-muted">{ctx.message}</p>;
  const { db, user } = ctx;
  const repo = researchRepository(db, user.id);
  const view = await repo.getVersion(versionId);
  if (!view) notFound();
  const versions = (await repo.listReports()).find((r) => r.report.id === view.report.id)?.versions ?? [];
  const hasPublished = versions.some((v) => v.status === "published" && v.id !== versionId);
  const refreshes = versions.find((v) => v.id === view.version.refreshesVersionId) ?? null;
  // Refresh from the latest version only, once it is published (a newer draft is the refresh in progress).
  const canRefresh = view.version.status === "published" && versions[0]?.id === versionId;
  const allClaims = view.sections.flatMap((sec) => sec.claims);
  const figureClaims = allClaims.map((c) => ({ ref: c.ref, period: c.period, figure: ResearchFigureSchema.safeParse(c.figure).data ?? null }));
  const needStatements = view.version.status === "draft" || figureClaims.some((c) => c.figure);
  const statements = needStatements ? await financialStatementsRepository(db).listForSecurity(view.security.id) : [];
  let review: ReviewDate | null = null;
  if (view.version.status === "draft") review = defaultReviewDate(dateInTimeZone(new Date(), "Australia/Sydney"), reportingRhythm(statements));
  const figureAudit = auditFigures(figureClaims, statements);
  const checks = evidenceChecksRepository(db, user.id);
  const [sourceChecks, reviews, claimChecks, outcomes] = await Promise.all([
    checks.latestSourceChecks([...new Set(allClaims.flatMap((c) => (c.source ? [c.source.id] : [])))]),
    checks.latestClaimReviews(allClaims.map((c) => c.id)),
    checks.latestClaimChecks(allClaims.map((c) => c.id)),
    checks.latestClaimOutcomes(allClaims.map((c) => c.id)),
  ]);
  const verdicts = new Map([...reviews].map(([id, r]) => [id, r.verdict] as const));
  // Catalysts from this version already in the calendar, as "date title".
  const analyst = AnalystFieldsSchema.safeParse(view.version.analyst);
  const dates = analyst.success ? analyst.data.catalysts.map((c) => c.date).sort() : [];
  const calendarTitles = new Set(
    dates.length
      ? (await catalystsRepository(db, user.id).between(plainDate(dates[0]!), plainDate(dates.at(-1)!), [view.security.id])).map((e) => `${e.eventDate} ${e.title}`)
      : [],
  );
  const evidence = evidenceStatus(
    allClaims.map((c) => ({
      id: c.id,
      sourceId: c.source?.id ?? null,
      excerpt: c.excerpt,
      evidenceDate: c.source ? plainDate(c.source.publishedOn ?? c.source.retrievedAt.toISOString().slice(0, 10)) : null,
    })),
    verdicts,
    new Map([...sourceChecks].map(([id, c]) => [id, c.outcome] as const)),
    dateInTimeZone(new Date(), "Australia/Sydney"),
    DEFAULT_REVIEW_INTERVAL_MONTHS,
  );
  return (
    <VersionView
      view={view}
      hasPublished={hasPublished}
      changes={hasPublished ? (changesSinceAccepted(versions, view.version.versionNumber) ?? proposedChange(view.version.summary)) : null}
      review={review}
      refreshes={refreshes}
      canRefresh={canRefresh}
      evidence={evidence}
      sourceChecks={sourceChecks}
      verdicts={verdicts}
      calendarTitles={calendarTitles}
      claimChecks={claimChecks}
      outcomes={outcomes}
      figureAudit={figureAudit}
    />
  );
}

function VersionView({
  view,
  hasPublished,
  changes,
  review,
  refreshes,
  canRefresh,
  evidence,
  sourceChecks,
  verdicts,
  calendarTitles,
  claimChecks,
  outcomes,
  figureAudit,
}: {
  figureAudit: FigureAudit;
  calendarTitles: ReadonlySet<string>;
  claimChecks: ReadonlyMap<string, ClaimCheckRow>;
  outcomes: ReadonlyMap<string, ClaimOutcomeRow>;
  evidence: EvidenceStatus;
  sourceChecks: ReadonlyMap<string, SourceCheckRow>;
  verdicts: ReadonlyMap<string, ClaimVerdict>;
  view: VersionView;
  hasPublished: boolean;
  changes: string | null;
  review: ReviewDate | null;
  refreshes: { id: string; versionNumber: number; asOf: string } | null;
  canRefresh: boolean;
}) {
  const { version, security, sections } = view;
  const checkSummary = claimCheckSummary([...claimChecks.values()]);
  const assessment = Assessment.safeParse(version.assessment);
  const sources = new Map(sections.flatMap((s) => s.claims).flatMap((c) => (c.source ? [[c.source.id, c.source] as const] : [])));
  const claimCount = sections.reduce((n, s) => n + s.claims.length, 0);
  const isDraft = version.status === "draft";
  // What Claude concluded comes first; the report's own order puts it last.
  const verdict = sections.find((s) => s.key === "assessment");
  const parts = sections.filter((s) => s !== verdict);

  return (
    <article className="flex max-w-3xl flex-col gap-7">
      <OpenTopic />
      <PageTitle
        back={{ href: companyHref(security.id, "research"), label: security.ticker }}
        title={
          <>
            <CompanyGlide id={security.id} part="name" text={security.name} /> <span className="block text-base font-normal text-muted">{security.exchange}: {security.ticker}</span>
          </>
        }
      >
        Report, version {version.versionNumber}. {isDraft ? "Draft, not yet reviewed" : `Accepted ${fullDate(savedDay(version.publishedAt!))}`}.
        {refreshes && (
          <>
            {" "}
            It updates{" "}
            <Link href={`/research/${refreshes.id}`} className="underline">
              version {refreshes.versionNumber}
            </Link>{" "}
            from {fullDate(refreshes.asOf)}.
          </>
        )}
      </PageTitle>

      {isDraft && (
        <WaitingLink to="review">Claude wrote this and it has not been reviewed. Check the key figures against their sources, then accept it.</WaitingLink>
      )}

      <div className="flex flex-col gap-3">
        <p className="text-[1.0625rem] leading-relaxed">{version.summary}</p>
        {version.changeSummary && (
          <p>
            <span className="font-semibold">What changed: </span>
            {version.changeSummary}
          </p>
        )}
      </div>

      <Facts
        items={[
          { label: "Researched on", value: fullDate(version.asOf) },
          { label: "Claims checked", value: `${evidence.checked} of ${claimCount}` },
          { label: "Sources", value: sources.size },
          { label: "Read again by", value: version.reviewDueOn ? fullDate(version.reviewDueOn) : "Not set" },
        ]}
      />

      {verdict && (
        <section aria-labelledby="s-assessment" className="flex flex-col gap-3">
          <h2 id="s-assessment" className="scroll-mt-4 text-xl font-semibold">
            {verdict.title}
          </h2>
          <div className="flex max-w-prose flex-col gap-3 leading-relaxed">
            <ResearchText text={verdict.body} />
          </div>
          {assessment.success && <AssessmentList assessment={assessment.data} />}
          <ClaimList claims={verdict.claims} verdicts={verdicts} versionId={version.id} claimChecks={claimChecks} outcomes={outcomes} />
        </section>
      )}

      <Jumps
        links={[
          ...parts.map((s) => ({ id: `s-${s.key}`, label: s.title })),
          ...(AnalystFieldsSchema.safeParse(version.analyst).success ? [{ id: "analyst", label: "Analyst view" }] : []),
          { id: "evidence", label: "Evidence" },
          { id: "sources", label: "Sources" },
        ]}
      />

      {parts.map((section) => (
        <section key={section.id} aria-labelledby={`s-${section.key}`} className="flex flex-col gap-3">
          <h2 id={`s-${section.key}`} className="scroll-mt-4 text-xl font-semibold">
            {section.title}
          </h2>
          <div className="flex max-w-prose flex-col gap-3 leading-relaxed">
            <ResearchText text={section.body} />
          </div>
          <ClaimList claims={section.claims} verdicts={verdicts} versionId={version.id} claimChecks={claimChecks} outcomes={outcomes} />
        </section>
      ))}

      <AnalystSection analyst={version.analyst} versionId={version.id} published={version.status === "published"} calendarTitles={calendarTitles} />

      <Section title="Evidence" id="evidence">
        <div className="flex flex-col gap-3">
          <div className="card flex flex-col items-start gap-3 p-4 text-[0.9375rem]" role="group" aria-label="Evidence status">
            <PartsBar
              parts={[
                { share: claimCount ? evidence.checked / claimCount : 0, tone: "good" },
                { share: claimCount ? (evidence.outdated + evidence.conflicting) / claimCount : 0, tone: "bad" },
              ]}
            />
            <p>{evidence.summary}</p>
            {checkSummary.summary && <p>{checkSummary.summary}</p>}
            {evidence.sources > 0 && (
              <form action={checkSourcesAction}>
                <input type="hidden" name="versionId" value={version.id} />
                <button type="submit" className="rounded border border-border px-3.5 py-1.5 text-sm">
                  {evidence.sourcesChecked ? "Check sources again" : "Check sources"}
                </button>
              </form>
            )}
          </div>
          {figureAudit.items.length > 0 && <FigureAuditSection audit={figureAudit} />}
          <p className="text-[0.84375rem] text-muted">
            Written in {version.producedBy}
            {version.playbookId ? `, using the ${findPlaybook(version.playbookId)?.title ?? version.playbookId} playbook, version ${version.playbookVersion}` : ""}.
          </p>
        </div>
      </Section>

      <Section title="Sources" id="sources">
        <Folded
          label="Sources"
          shown={5}
          items={[...sources.values()].map((s) => (
            <li key={s.id} className="py-3 text-[0.9375rem]">
              <a href={s.url ?? "#"} className="font-semibold underline" target="_blank" rel="noreferrer noopener">
                {s.title}
              </a>
              <span className="mt-0.5 block text-[0.84375rem] text-muted">
                {s.publisher}
                {s.publishedOn ? `, published ${fullDate(s.publishedOn)}` : ""}
                {s.periodCovered ? `, covers ${s.periodCovered}` : ""}, read {fullDate(savedDay(s.retrievedAt))}
              </span>
              {sourceChecks.size > 0 && <SourceCheckNote check={sourceChecks.get(s.id)} />}
            </li>
          ))}
        />
      </Section>

      {isDraft && (
        <WaitingCard id="review" title="Accept this report">
          <PublishForm versionId={version.id} needsChangeSummary={hasPublished} proposedChange={changes} defaultReviewDueOn={review?.date ?? ""} reviewReason={review?.reason ?? ""} />
          <form action={deleteDraftAction}>
            <input type="hidden" name="versionId" value={version.id} />
            <button type="submit" className="min-h-11 text-sm text-muted underline hover:text-negative">
              Delete this draft
            </button>
          </form>
        </WaitingCard>
      )}
      {canRefresh && (
        <section aria-labelledby="refresh" className="card flex flex-col gap-3 p-4">
          <h2 id="refresh" className="text-lg font-semibold">
            Bring this report up to date
          </h2>
          <p className="text-[0.9375rem] text-muted">
            {version.reviewDueOn && version.reviewDueOn <= dateInTimeZone(new Date(), "Australia/Sydney") ? `This was due to be read again on ${fullDate(version.reviewDueOn)}. ` : ""}
            A new Claude chat writes the update from these instructions, which include this version. Importing its answer creates version {version.versionNumber + 1} as a draft; this version stays as it
            is.
          </p>
          <RefreshForm versionId={version.id} />
        </section>
      )}
      <List label="Next">
        <LinkRow href={companyHref(security.id, "thesis")} title="Your reasons, decisions and notes" detail={`What you think of ${security.ticker} after reading this`} />
      </List>
    </article>
  );
}

const OUTCOME_STYLE: Record<SourceCheckRow["outcome"], string> = {
  reachable: "text-positive",
  not_found: "text-negative",
  unreachable: "text-muted",
  refused: "text-muted",
  wrong_type: "text-muted",
};

function SourceCheckNote({ check }: { check: SourceCheckRow | undefined }) {
  if (!check) return <span className="mt-0.5 block text-[0.84375rem] text-muted">Not opened yet.</span>;
  return (
    <span className={`mt-0.5 block text-[0.84375rem] ${OUTCOME_STYLE[check.outcome]}`}>
      {check.note} Checked {fullDate(savedDay(check.checkedAt))}.
      {check.excerptsChecked > 0 ? ` ${check.excerptsFound} of ${check.excerptsChecked} quoted excerpts found on the page.` : ""}
    </span>
  );
}

const AUDIT_LABELS: Record<FigureAudit["items"][number]["status"], string> = {
  matches: "Matches",
  differs: "Differs",
  other_currency: "Stored in another currency",
  missing_period: "Period not stored",
  missing_line: "Line not stored",
};

/** Figures in the research checked against Orion's stored statements (issue #239). */
function FigureAuditSection({ audit }: { audit: FigureAudit }) {
  const { counts } = audit;
  const caveats = counts.differs + counts.other_currency + counts.missing_period + counts.missing_line;
  return (
    <section aria-labelledby="figure-check" className="card flex flex-col gap-1 p-4 text-[0.9375rem]">
      <h3 id="figure-check" className="font-semibold">
        Figures against stored statements
      </h3>
      <p>
        {counts.matches} of {audit.items.length} reported figure{audit.items.length === 1 ? "" : "s"} match Orion&apos;s stored statements
        {counts.differs > 0 ? `; ${counts.differs} differ${counts.differs === 1 ? "s" : ""}` : ""}
        {caveats - counts.differs > 0 ? `; ${caveats - counts.differs} could not be checked` : ""}.
        {audit.noStatements && <span className="text-muted"> Orion holds no statements for this company yet, so nothing could be compared.</span>}
      </p>
      {caveats > 0 && (
        <ul aria-label="Figure check" className="mt-2 divide-y divide-border border-t border-border">
          {audit.items
            .filter((i) => i.status !== "matches")
            .map((i) => (
              <li key={i.ref} className="flex items-start justify-between gap-4 py-2.5">
                <span className="min-w-0">
                  {i.lineLabel}, {i.period}{" "}
                  <a href={`#${i.ref}`} className="figure text-[0.8125rem] underline">
                    {i.ref}
                  </a>
                  <span className={`block text-[0.84375rem] ${i.status === "differs" ? "font-semibold text-negative" : "text-muted"}`}>{AUDIT_LABELS[i.status]}</span>
                </span>
                <span className="figure shrink-0 text-right tabular-nums">
                  {i.stated}
                  {i.stored && (
                    <span className="block text-[0.84375rem] text-muted" title={i.storedFrom ?? undefined}>
                      stored {i.stored}
                    </span>
                  )}
                </span>
              </li>
            ))}
        </ul>
      )}
    </section>
  );
}

const VIEWS: Record<string, { label: string; style: string }> = {
  strong: { label: "Strong", style: "text-positive" },
  adequate: { label: "Adequate", style: "text-foreground" },
  weak: { label: "Weak", style: "text-negative" },
  insufficient_evidence: { label: "Not enough evidence", style: "text-muted" },
};

/** "Risk: Weak" reads as good news and "Valuation: Strong" as an expensive share, so these two say what they mean. The stored rating is unchanged. */
const VIEW_WORDS: Partial<Record<string, Record<string, string>>> = {
  risk: { strong: "Low", adequate: "Moderate", weak: "High" },
  valuation: { strong: "Cheap", adequate: "Fair", weak: "Expensive" },
};

/** Each part of the business rated; a tap shows why. The rating is always a word, never only a colour. */
function AssessmentList({ assessment }: { assessment: z.infer<typeof Assessment> }) {
  const label = (id: string) => ASSESSMENT_DIMENSIONS.find((d) => d.id === id)?.label ?? id;
  return (
    <>
      <div className="card p-4">
        <h3 className="font-semibold">Conclusion</h3>
        <div className="mt-1 flex flex-col gap-2">
          <ResearchText text={assessment.conclusion} />
        </div>
      </div>
      <ul aria-label="Ratings" className="card divide-y divide-border px-4 text-[0.9375rem]">
        {assessment.ratings.map((r) => {
          const view = VIEWS[r.view] ?? { label: r.view, style: "" };
          return (
            <li key={r.dimension}>
              <details className="group/topic">
                <summary className="flex min-h-11 items-center gap-3 py-2">
                  <h3 className="min-w-0 flex-1 font-semibold">{label(r.dimension)}</h3>
                  <span className={`shrink-0 font-semibold ${view.style}`}>{VIEW_WORDS[r.dimension]?.[r.view] ?? view.label}</span>
                  <Unfolds />
                </summary>
                <div className="flex flex-col gap-2 text-muted">
                  <ResearchText text={r.reasoning} />
                </div>
                <p className="mt-1 pb-3 text-[0.84375rem] text-muted">Uncertainty: {r.uncertainty}</p>
              </details>
            </li>
          );
        })}
      </ul>
    </>
  );
}
