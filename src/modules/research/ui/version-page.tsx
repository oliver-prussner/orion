import Link from "next/link";
import { findPlaybook } from "@/core/research/playbooks";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { z } from "zod";
import { evidenceChecksRepository, isForwardLooking, type ClaimCheckRow, type ClaimOutcomeRow, type ClaimVerdict, type SourceCheckRow } from "@/core/db/repositories/evidence-checks";
import { ClaimOutcomeForm } from "./claim-outcome-form";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { researchRepository, type ClaimView, type VersionView } from "@/core/db/repositories/research";
import { databaseConfigured } from "@/core/db/server";
import { dateInTimeZone, plainDate } from "@/core/finance";
import { claimCheckSummary, evidenceStatus, type EvidenceStatus } from "@/core/research/evidence-status";
import { ASSESSMENT_DIMENSIONS, ResearchFigureSchema } from "@/core/research/report-file";
import { auditFigures, type FigureAudit } from "@/core/research/figure-audit";
import { DEFAULT_REVIEW_INTERVAL_MONTHS, defaultReviewDate, reportingRhythm, type ReviewDate } from "@/core/research/review";
import { deleteDraftAction } from "./actions";
import { checkSourcesAction, decideClaimCheckAction, reviewClaimAction } from "./evidence-actions";
import { EvidenceLabel } from "./evidence-label";
import { PublishForm } from "./publish-form";
import { RefreshForm } from "./refresh-form";
import { AnalystSection } from "./analyst-section";
import { catalystsRepository } from "@/core/db/repositories/catalysts";
import { AnalystFieldsSchema } from "@/core/research/analyst-fields";
import { ResearchText } from "./research-text";
import { requireUserDb } from "@/core/auth/require-user-db";

const Assessment = z.object({
  ratings: z.array(z.object({ dimension: z.string(), view: z.string(), uncertainty: z.string(), reasoning: z.string() })),
  conclusion: z.string(),
});

export function ResearchVersionPage({ params }: { params: Promise<{ versionId: string }> }) {
  return (
    <section className="mx-auto max-w-4xl px-6 py-10">
      <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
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

  return (
    <article className="flex flex-col gap-8">
      <header className="flex flex-col gap-2">
        <nav className="flex gap-3 text-sm text-muted">
          <Link href="/research" className="underline">
            Research library
          </Link>
          <Link href={`/research/security/${security.id}`} className="underline">
            Thesis, decisions and notes
          </Link>
        </nav>
        <h1 className="text-2xl font-semibold tracking-tight">
          {security.name} <span className="text-base font-normal text-muted">{security.exchange}: {security.ticker}</span>
        </h1>
        <p className="text-sm text-muted">
          Version {version.versionNumber} · {isDraft ? "Draft, not yet reviewed" : `Published ${version.publishedAt!.toISOString().slice(0, 10)}`} · research as of {version.asOf} · written in{" "}
          {version.producedBy} · {claimCount} claims, {sources.size} sources
          {version.playbookId ? ` · ${findPlaybook(version.playbookId)?.title ?? version.playbookId} playbook, version ${version.playbookVersion}` : ""}
          {version.reviewDueOn ? ` · review by ${version.reviewDueOn}` : ""}
        </p>
        {refreshes && (
          <p className="text-sm">
            Refreshes{" "}
            <Link href={`/research/${refreshes.id}`} className="underline">
              version {refreshes.versionNumber}
            </Link>{" "}
            (research as of {refreshes.asOf}).
          </p>
        )}
        <p>{version.summary}</p>
        {version.changeSummary && (
          <p className="text-sm">
            <span className="font-medium">What changed: </span>
            {version.changeSummary}
          </p>
        )}
        {isDraft && (
          <p className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
            This research was written by Claude and has not been reviewed. Its claims are marked unverified: check the key figures against the linked sources before you publish or rely on it.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3 text-sm" aria-label="Evidence status">
          <span>
            <span className="font-medium">Evidence: </span>
            {evidence.summary}
          </span>
          {checkSummary.summary && <span>{checkSummary.summary}</span>}
          {evidence.sources > 0 && (
            <form action={checkSourcesAction}>
              <input type="hidden" name="versionId" value={version.id} />
              <button type="submit" className="rounded border border-border px-2 py-1 text-xs">
                {evidence.sourcesChecked ? "Check sources again" : "Check sources"}
              </button>
            </form>
          )}
        </div>
      </header>

      {figureAudit.items.length > 0 && <FigureAuditSection audit={figureAudit} />}

      {sections.map((section) => (
        <section key={section.id} aria-labelledby={`s-${section.key}`} className="flex flex-col gap-3">
          <h2 id={`s-${section.key}`} className="text-lg font-semibold">
            {section.title}
          </h2>
          <div className="flex flex-col gap-2 leading-relaxed">
            <ResearchText text={section.body} />
          </div>
          {section.key === "assessment" && assessment.success && <AssessmentTable assessment={assessment.data} />}
          <ClaimList claims={section.claims} verdicts={verdicts} versionId={version.id} claimChecks={claimChecks} outcomes={outcomes} />
        </section>
      ))}

      <AnalystSection analyst={version.analyst} versionId={version.id} calendarTitles={calendarTitles} />

      <section aria-labelledby="sources" className="flex flex-col gap-2">
        <h2 id="sources" className="text-lg font-semibold">
          Sources
        </h2>
        <ol className="list-decimal pl-5 text-sm">
          {[...sources.values()].map((s) => (
            <li key={s.id}>
              <a href={s.url ?? "#"} className="underline" target="_blank" rel="noreferrer noopener">
                {s.title}
              </a>{" "}
              <span className="text-muted">
                {s.publisher}
                {s.publishedOn ? `, published ${s.publishedOn}` : ""}
                {s.periodCovered ? `, covers ${s.periodCovered}` : ""}, retrieved {s.retrievedAt.toISOString().slice(0, 10)}
              </span>
              <SourceCheckNote check={sourceChecks.get(s.id)} />
            </li>
          ))}
        </ol>
      </section>

      {isDraft && (
        <section aria-labelledby="review" className="flex flex-col gap-4 rounded-lg border border-border p-4">
          <h2 id="review" className="text-lg font-semibold">
            Review
          </h2>
          <PublishForm versionId={version.id} needsChangeSummary={hasPublished} defaultReviewDueOn={review?.date ?? ""} reviewReason={review?.reason ?? ""} />
          <form action={deleteDraftAction}>
            <input type="hidden" name="versionId" value={version.id} />
            <button type="submit" className="text-sm text-muted underline hover:text-red-600">
              Delete this draft
            </button>
          </form>
        </section>
      )}
      {canRefresh && (
        <section aria-labelledby="refresh" className="flex flex-col gap-3 rounded-lg border border-border p-4">
          <h2 id="refresh" className="text-lg font-semibold">
            Refresh this research
          </h2>
          <p className="text-sm text-muted">
            {version.reviewDueOn && version.reviewDueOn <= dateInTimeZone(new Date(), "Australia/Sydney") ? `This research was due for review on ${version.reviewDueOn}. ` : ""}
            A refresh is written in a new Claude chat from these instructions, which include this version for checking. Importing the answer creates version {version.versionNumber + 1} as a draft
            linked to this one. This version stays as it is.
          </p>
          <RefreshForm versionId={version.id} />
        </section>
      )}
    </article>
  );
}

const OUTCOME_STYLE: Record<SourceCheckRow["outcome"], string> = {
  reachable: "text-green-700 dark:text-green-400",
  not_found: "text-red-600",
  unreachable: "text-amber-700 dark:text-amber-300",
  refused: "text-muted",
  wrong_type: "text-amber-700 dark:text-amber-300",
};

function SourceCheckNote({ check }: { check: SourceCheckRow | undefined }) {
  if (!check) return <span className="block text-xs text-muted">Not fetched yet.</span>;
  return (
    <span className={`block text-xs ${OUTCOME_STYLE[check.outcome]}`}>
      {check.note} Checked {check.checkedAt.toISOString().slice(0, 10)}.
      {check.excerptsChecked > 0 ? ` ${check.excerptsFound} of ${check.excerptsChecked} quoted excerpts found on the page.` : ""}
    </span>
  );
}

const VERDICTS: { value: ClaimVerdict; label: string }[] = [
  { value: "checked", label: "Checked" },
  { value: "outdated", label: "Outdated" },
  { value: "conflicting", label: "Conflicting" },
];

const CHECK_WORDS: Record<ClaimCheckRow["verdict"], string> = { supported: "supported by the source", contradicted: "contradicted by the source", not_found: "not found in the source" };

/** A check Claude saved through the connector (issue #238): accept to record it as ollie's review, or dismiss it. */
function ClaimCheckNote({ check, versionId, label }: { check: ClaimCheckRow; versionId: string; label: string }) {
  return (
    <div className="flex flex-col gap-1 rounded border border-border px-2 py-1 text-xs" role="group" aria-label={`Claude's check of claim ${label}`}>
      <p>
        <span className="font-medium">Claude: {CHECK_WORDS[check.verdict]}</span> (read {check.sourceReadOn}
        {check.status === "accepted" ? ", accepted" : ", draft"})
        {check.excerpt ? ` · “${check.excerpt}”` : ""}
        {check.note ? ` · ${check.note}` : ""}
      </p>
      {check.status === "pending" && (
        <div className="flex gap-1">
          {(["accept", "dismiss"] as const).map((decision) => (
            <form key={decision} action={decideClaimCheckAction}>
              <input type="hidden" name="versionId" value={versionId} />
              <input type="hidden" name="checkId" value={check.id} />
              <input type="hidden" name="decision" value={decision} />
              <button type="submit" className="rounded border border-border px-1.5">
                {decision === "accept" ? "Accept" : "Dismiss"}
              </button>
            </form>
          ))}
        </div>
      )}
    </div>
  );
}

/** ollie's verdict on a claim after reading its source. */
function ClaimReview({ claimId, versionId, verdict, label }: { claimId: string; versionId: string; verdict: ClaimVerdict | undefined; label: string }) {
  return (
    <div className="flex flex-wrap items-center gap-1" role="group" aria-label={`Review claim ${label}`}>
      {VERDICTS.map((v) => (
        <form key={v.value} action={reviewClaimAction}>
          <input type="hidden" name="versionId" value={versionId} />
          <input type="hidden" name="claimId" value={claimId} />
          <input type="hidden" name="verdict" value={v.value} />
          <button
            type="submit"
            aria-pressed={verdict === v.value}
            className={`rounded border px-1.5 text-xs ${verdict === v.value ? "border-foreground font-medium" : "border-border text-muted"}`}
          >
            {v.label}
          </button>
        </form>
      ))}
    </div>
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
    <section aria-labelledby="figure-check" className="flex flex-col gap-2 rounded-lg border border-border p-4 text-sm">
      <h2 id="figure-check" className="text-base font-semibold">
        Figures against stored statements
      </h2>
      <p>
        {counts.matches} of {audit.items.length} reported figure{audit.items.length === 1 ? "" : "s"} match Orion&apos;s stored statements
        {counts.differs > 0 ? `; ${counts.differs} differ${counts.differs === 1 ? "s" : ""}` : ""}
        {caveats - counts.differs > 0 ? `; ${caveats - counts.differs} could not be checked` : ""}.
        {audit.noStatements && <span className="text-muted"> Orion holds no statements for this company yet, so nothing could be compared.</span>}
      </p>
      {caveats > 0 && (
        <table className="w-full text-left" aria-label="Figure check">
          <thead className="text-muted">
            <tr>
              <th className="py-1 pr-3 font-normal">Claim</th>
              <th className="py-1 pr-3 font-normal">Line and period</th>
              <th className="py-1 pr-3 font-normal">Research says</th>
              <th className="py-1 pr-3 font-normal">Stored</th>
              <th className="py-1 font-normal">Result</th>
            </tr>
          </thead>
          <tbody>
            {audit.items
              .filter((i) => i.status !== "matches")
              .map((i) => (
                <tr key={i.ref} className="border-t border-border">
                  <td className="py-1 pr-3">
                    <a href={`#${i.ref}`} className="font-mono text-xs underline">
                      {i.ref}
                    </a>
                  </td>
                  <td className="py-1 pr-3">
                    {i.lineLabel}, {i.period}
                  </td>
                  <td className="py-1 pr-3">{i.stated}</td>
                  <td className="py-1 pr-3" title={i.storedFrom ?? undefined}>
                    {i.stored ?? "–"}
                  </td>
                  <td className={`py-1 ${i.status === "differs" ? "font-medium text-red-700 dark:text-red-400" : "text-muted"}`}>{AUDIT_LABELS[i.status]}</td>
                </tr>
              ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

const OUTCOME_LABELS: Record<ClaimOutcomeRow["outcome"], string> = { right: "Came true", partly: "Partly came true", wrong: "Did not come true" };

function OutcomeNote({ outcome }: { outcome: ClaimOutcomeRow }) {
  return (
    <p className="text-xs">
      <span className="font-medium">{OUTCOME_LABELS[outcome.outcome]}</span>
      <span className="text-muted">
        {" "}
        ({outcome.resolvedOn}): {outcome.evidence}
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
  versionId?: string;
  claimChecks?: ReadonlyMap<string, ClaimCheckRow>;
  outcomes?: ReadonlyMap<string, ClaimOutcomeRow>;
}) {
  return (
    <details className="rounded border border-border px-3 py-2 text-sm">
      <summary className="cursor-pointer text-muted">
        {claims.length} claim{claims.length === 1 ? "" : "s"}
      </summary>
      <ul className="mt-2 flex flex-col gap-3">
        {claims.map((c) => (
          <li key={c.id} id={c.ref} className="flex flex-col gap-1 target:bg-amber-50 dark:target:bg-amber-950">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-muted">{c.ref}</span>
              <EvidenceLabel category={c.category} />
              {verdicts?.get(c.id) ? (
                <span className="text-xs font-medium">{verdicts.get(c.id)}</span>
              ) : (
                c.status !== "current" && <span className="text-xs text-muted">{c.status}</span>
              )}
              {c.period && <span className="text-xs text-muted">{c.period}</span>}
            </div>
            <p>{c.text}</p>
            {c.source && (
              <p className="text-xs text-muted">
                Source:{" "}
                <a href={c.source.url ?? "#"} className="underline" target="_blank" rel="noreferrer noopener">
                  {c.source.title}
                </a>
                {c.page ? `, page ${c.page}` : ""}
                {c.excerpt ? ` · “${c.excerpt}”` : ""}
              </p>
            )}
            {versionId && claimChecks?.get(c.id) && <ClaimCheckNote check={claimChecks.get(c.id)!} versionId={versionId} label={c.ref} />}
            {versionId && <ClaimReview claimId={c.id} versionId={versionId} verdict={verdicts?.get(c.id)} label={c.ref} />}
            {outcomes?.get(c.id) && <OutcomeNote outcome={outcomes.get(c.id)!} />}
            {versionId && isForwardLooking(c.category) && <ClaimOutcomeForm claimId={c.id} versionId={versionId} label={c.ref} />}
          </li>
        ))}
      </ul>
    </details>
  );
}

const VIEW_LABELS: Record<string, string> = { strong: "Strong", adequate: "Adequate", weak: "Weak", insufficient_evidence: "Insufficient evidence" };

function AssessmentTable({ assessment }: { assessment: z.infer<typeof Assessment> }) {
  const label = (id: string) => ASSESSMENT_DIMENSIONS.find((d) => d.id === id)?.label ?? id;
  return (
    <div className="flex flex-col gap-3">
      <table className="w-full text-left text-sm">
        <thead className="text-muted">
          <tr>
            <th className="py-1 pr-3 font-normal">Dimension</th>
            <th className="py-1 pr-3 font-normal">View</th>
            <th className="py-1 pr-3 font-normal">Uncertainty</th>
            <th className="py-1 font-normal">Reasoning</th>
          </tr>
        </thead>
        <tbody>
          {assessment.ratings.map((r) => (
            <tr key={r.dimension} className="border-t border-border align-top">
              <td className="py-1 pr-3">{label(r.dimension)}</td>
              <td className="py-1 pr-3">{VIEW_LABELS[r.view] ?? r.view}</td>
              <td className="py-1 pr-3">{r.uncertainty}</td>
              <td className="py-1">
                <ResearchText text={r.reasoning} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div>
        <h3 className="font-medium">Conclusion</h3>
        <ResearchText text={assessment.conclusion} />
      </div>
    </div>
  );
}
