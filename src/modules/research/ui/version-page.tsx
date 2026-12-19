import Link from "next/link";
import { findPlaybook } from "@/core/research/playbooks";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { researchRepository, type ClaimView, type VersionView } from "@/core/db/repositories/research";
import { databaseConfigured, getDb } from "@/core/db/server";
import { dateInTimeZone } from "@/core/finance";
import { ASSESSMENT_DIMENSIONS } from "@/core/research/report-file";
import { defaultReviewDate, reportingRhythm, type ReviewDate } from "@/core/research/review";
import { deleteDraftAction } from "./actions";
import { EvidenceLabel } from "./evidence-label";
import { PublishForm } from "./publish-form";
import { RefreshForm } from "./refresh-form";
import { ResearchText } from "./research-text";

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
  const user = await signedInUser();
  if (!user) return <p className="text-sm text-muted">Please sign in again.</p>;
  const repo = researchRepository(getDb(), user.id);
  const view = await repo.getVersion(versionId);
  if (!view) notFound();
  const db = getDb();
  const versions = (await repo.listReports()).find((r) => r.report.id === view.report.id)?.versions ?? [];
  const hasPublished = versions.some((v) => v.status === "published" && v.id !== versionId);
  const refreshes = versions.find((v) => v.id === view.version.refreshesVersionId) ?? null;
  // Refresh from the latest version only, once it is published (a newer draft is the refresh in progress).
  const canRefresh = view.version.status === "published" && versions[0]?.id === versionId;
  let review: ReviewDate | null = null;
  if (view.version.status === "draft") {
    const statements = await financialStatementsRepository(db).listForSecurity(view.security.id);
    review = defaultReviewDate(dateInTimeZone(new Date(), "Australia/Sydney"), reportingRhythm(statements));
  }
  return <VersionView view={view} hasPublished={hasPublished} review={review} refreshes={refreshes} canRefresh={canRefresh} />;
}

function VersionView({
  view,
  hasPublished,
  review,
  refreshes,
  canRefresh,
}: {
  view: VersionView;
  hasPublished: boolean;
  review: ReviewDate | null;
  refreshes: { id: string; versionNumber: number; asOf: string } | null;
  canRefresh: boolean;
}) {
  const { version, security, sections } = view;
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
      </header>

      {sections.map((section) => (
        <section key={section.id} aria-labelledby={`s-${section.key}`} className="flex flex-col gap-3">
          <h2 id={`s-${section.key}`} className="text-lg font-semibold">
            {section.title}
          </h2>
          <div className="flex flex-col gap-2 leading-relaxed">
            <ResearchText text={section.body} />
          </div>
          {section.key === "assessment" && assessment.success && <AssessmentTable assessment={assessment.data} />}
          <ClaimList claims={section.claims} />
        </section>
      ))}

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

export function ClaimList({ claims }: { claims: ClaimView[] }) {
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
              {c.status !== "current" && <span className="text-xs text-muted">{c.status}</span>}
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
