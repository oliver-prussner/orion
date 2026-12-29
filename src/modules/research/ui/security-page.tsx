import { coverageRepository } from "@/core/db/repositories/coverage";
import { CoverageLine } from "./coverage-line";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { z } from "zod";
import { bearCaseDebatesRepository } from "@/core/db/repositories/bear-case-debates";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { journalRepository } from "@/core/db/repositories/journal";
import { researchRepository } from "@/core/db/repositories/research";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { databaseConfigured } from "@/core/db/server";
import { dateInTimeZone } from "@/core/finance";
import { VERDICT_LABELS } from "@/core/research/bear-case-file";
import { DEFAULT_BEAR_CASE_MAX_AGE_DAYS } from "@/core/research/buy-checks";
import { BearCaseImportForm, BearCaseInstructionsForm } from "./bear-case-forms";
import { deleteNoteAction } from "./journal-actions";
import { thesisDraftsRepository } from "@/core/db/repositories/thesis-drafts";
import { thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { thesisState } from "@/core/theses/health";
import { THESIS_METRICS } from "@/core/theses/structure";
import { pillarsToFields } from "../services/thesis-form";
import { DecisionForm, NoteForm, ThesisForm } from "./journal-forms";
import { ProposedThesis } from "./thesis-drafts";
import { ThesisStructure } from "./thesis-structure";
import { CashFlowSection } from "./cash-flow-section";
import { CredibilitySection } from "./credibility-section";
import { BiasSection } from "./bias-section";
import { IdeaSection } from "./idea-section";
import { PredictionsSection } from "./predictions-section";
import { PriceSection } from "./price-section";
import { RelationshipsSection } from "./relationships-section";
import { RetrospectiveSection } from "./retrospective-section";
import { ScoresSection } from "./scores-section";
import { TimelineSection } from "./timeline-section";
import { COMPANY_PARTS, companyPartHref, parseCompanyPart, type CompanySection } from "@/lib/company-links";
import { CompanyWaiting } from "@/lib/ui/company-glide";
import { fullDate } from "@/lib/ui/dates";
import { DeleteButton } from "@/lib/ui/delete-button";
import { Fold, LinkRow, List, TabBar } from "@/lib/ui/kit";
import { CompanyHeader, CompanyOverview } from "./company-overview";
import { OpenPart } from "./open-part";
import { requireUserDb } from "@/core/auth/require-user-db";

/**
 * Everything Orion holds on one security's research (issue #43): research
 * versions, the current thesis and its history, the decisions log and notes.
 * Holdings and watchlist items link here by security id.
 */

const RESEARCH_SECTIONS = [
  ["research", "Reports"],
  ["bear-case", "Case against"],
  ["what-changed", "What changed"],
  ["runway", "Cash"],
  ["credibility", "Management"],
  ["relationships", "Links"],
] as const;

const NOTES_SECTIONS = [
  ["thesis", "Why I own it"],
  ["decisions", "Decisions"],
  ["notes", "Notes"],
  ["idea-pipeline", "Idea"],
  ["bias-checks", "Bias checks"],
] as const;

interface PageProps {
  params: Promise<{ securityId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export function ResearchSecurityPage(props: PageProps) {
  return (
    <section className="page">
      <Suspense
        fallback={
          // The inner one is for the first page load, when the address is not known yet.
          <Suspense fallback={<div aria-hidden className="waiting mt-8 h-8 w-44" />}>
            <CompanyWaiting />
          </Suspense>
        }
      >
        <SecurityContent {...props} />
      </Suspense>
    </section>
  );
}

const ACTION_LABELS = { buy: "Buy", sell: "Sell", hold: "Hold", watch: "Watch", pass: "Pass" } as const;

async function SecurityContent({ params, searchParams }: PageProps) {
  await connection();
  const { securityId } = await params;
  const part = parseCompanyPart((await searchParams).show);
  if (!databaseConfigured() || !z.uuid().safeParse(securityId).success) notFound();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <p className="text-sm text-muted">{ctx.message}</p>;
  const { db, user } = ctx;
  const security = (await securityMasterRepository(db).findByIdsWithExchange([securityId])).get(securityId);
  if (!security) notFound();

  const journal = journalRepository(db, user.id);
  const [report, theses, decisions, notes, bearCases, policy, coverage, [proposedThesis]] = await Promise.all([
    researchRepository(db, user.id)
      .listReports()
      .then((all) => all.find((r) => r.security.id === securityId) ?? null),
    journal.thesisHistory(securityId),
    journal.decisions(securityId),
    journal.notes(securityId),
    bearCasesRepository(db, user.id).list(securityId),
    investmentPolicyRepository(db, user.id).current(),
    coverageRepository(db, user.id).forSecurity(securityId),
    thesisDraftsRepository(db, user.id).pending(securityId),
  ]);
  const current = theses[0] ?? null;
  const [debates, latestChecks] = await Promise.all([
    bearCaseDebatesRepository(db, user.id).latestPublishedByBearCase(bearCases.map((b) => b.id)),
    current ? thesisChecksRepository(db, user.id).latest([current.id]) : null,
  ]);
  const bearCaseMaxAge = policy?.bearCaseMaxAgeDays ?? DEFAULT_BEAR_CASE_MAX_AGE_DAYS;
  const versions = report?.versions ?? [];
  const published = versions.find((v) => v.status === "published") ?? null;
  const links = {
    securityId,
    publishedVersionId: published?.id ?? null,
    publishedVersionLabel: published ? `published research v${published.versionNumber} (as of ${fullDate(published.asOf)})` : null,
  };
  const checks = current ? latestChecks?.get(current.id) : undefined;
  const structure = current ? thesisState(current.pillars, checks) : null;
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const versionLabel = (id: string | null) => {
    const v = versions.find((x) => x.id === id);
    return v ? (
      <Link href={`/research/${v.id}`} className="underline">
        research v{v.versionNumber}
      </Link>
    ) : null;
  };

  return (
    <article className="flex flex-col gap-6">
      <OpenPart securityId={securityId} part={part} />
      <CompanyHeader db={db} userId={user.id} security={security} name={report?.security.name ?? security.name} today={today} />
      <TabBar label="Parts of this company" tabs={COMPANY_PARTS.map((p) => ({ href: companyPartHref(securityId, p.id), label: p.label, current: p.id === part }))} />

      {part === "overview" && (
        <CompanyOverview
          db={db}
          userId={user.id}
          securityId={securityId}
          today={today}
          published={published}
          draftVersionId={versions[0]?.status === "draft" ? versions[0].id : null}
          thesis={current && { statement: current.statement, health: structure?.health ?? null }}
          thesisProposed={proposedThesis !== undefined}
        />
      )}

      {part === "research" && (
        <>
          <OnThisPage sections={RESEARCH_SECTIONS} />
            <section aria-labelledby="research" className="flex flex-col gap-2">
              <h2 id="research" className="text-lg font-semibold">
                Research
              </h2>
              {versions.length === 0 ? (
                <p className="text-sm text-muted">
                  No research yet. Make instructions and import a file on the{" "}
                  <Link href="/research" className="underline">
                    Research page
                  </Link>
                  .
                </p>
              ) : (
                <ul className="flex flex-col gap-1 text-sm">
                  {versions.map((v) => (
                    <li key={v.id}>
                      <Link href={`/research/${v.id}`} className="underline">
                        Version {v.versionNumber}
                      </Link>{" "}
                      <span className="text-muted">
                        {v.status === "published" ? `published ${fullDate(v.publishedAt!.toISOString().slice(0, 10))}` : "draft"} · as of {fullDate(v.asOf)}
                        {v.reviewDueOn ? ` · review by ${fullDate(v.reviewDueOn)}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-labelledby="bear-case" className="flex flex-col gap-3">
              <h2 id="bear-case" className="text-lg font-semibold">
                The case against
              </h2>
              <p className="text-sm text-muted">
                The strongest case against owning this stock, written in a separate Claude chat that has not seen your research. A buy needs a published bear case from the last{" "}
                {bearCaseMaxAge} days{policy?.bearCaseMaxAgeDays ? ` (investment policy v${policy.versionNumber})` : ""}.
              </p>
              {bearCases.length > 0 && (
                <ul className="flex flex-col gap-1 text-sm">
                  {bearCases.map((b) => (
                    <li key={b.id}>
                      <Link href={`/research/bear-case/${b.id}`} className="underline">
                        Bear case {b.versionNumber}
                      </Link>{" "}
                      <span className="text-muted">
                        {b.status === "published" ? `published ${fullDate(b.publishedAt!.toISOString().slice(0, 10))}` : "draft"} · as of {fullDate(b.asOf)} · {VERDICT_LABELS[b.verdict]}
                        {debates.has(b.id) && ` · debate: ${debates.get(b.id)!.unansweredCount} unanswered, ${debates.get(b.id)!.partlyAnsweredCount} partly answered`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <Fold summary={bearCases.length === 0 ? "Get a case against" : "Get a new case against"}>
              <BearCaseInstructionsForm securityId={securityId} />
                <BearCaseImportForm securityId={securityId} />
            </Fold>
            </section>

            <TimelineSection db={db} userId={user.id} securityId={securityId} today={today} />
            <CashFlowSection db={db} userId={user.id} securityId={securityId} currency={security.currency} today={today} />
            <CredibilitySection db={db} userId={user.id} securityId={securityId} today={today} />
            <RelationshipsSection db={db} userId={user.id} securityId={securityId} label={`${security.exchangeCode}:${security.ticker}`} today={today} />
            <section aria-labelledby="coverage" className="flex flex-col gap-2">
              <h2 id="coverage" className="text-lg font-semibold">
                How closely Orion follows it
              </h2>
              <CoverageLine securityId={securityId} coverage={coverage} />
            </section>
        </>
      )}

      {part === "value" && (
        <>
          <ValuationLink securityId={securityId} />
          <PriceSection db={db} userId={user.id} security={security} today={today} />
            <RetrospectiveSection
              db={db}
              userId={user.id}
              securityId={securityId}
              currency={security.currency}
              today={today}
              decisions={decisions.map((d) => ({ id: d.id, label: `${ACTION_LABELS[d.action]} on ${fullDate(d.decidedOn)}` }))}
            />
          <PredictionsSection db={db} userId={user.id} securityId={securityId} />
        </>
      )}

      {part === "scores" && <ScoresSection db={db} userId={user.id} securityId={securityId} />}

      {part === "notes" && (
        <>
          <OnThisPage sections={NOTES_SECTIONS} />
            <section aria-labelledby="thesis" className="flex flex-col gap-3">
              <h2 id="thesis" className="text-lg font-semibold">
                Your reasons for owning it
              </h2>
              {current ? (
                <div className="flex flex-col gap-1 card p-4 text-sm">
                  <p className="text-xs text-muted">
                    Version {current.versionNumber} · {fullDate(current.createdAt.toISOString().slice(0, 10))}
                    {current.conviction ? ` · conviction ${current.conviction} of 5` : ""} {current.researchVersionId && <>· relies on {versionLabel(current.researchVersionId)}</>}
                  </p>
                  <p className="whitespace-pre-wrap">{current.statement}</p>
                  <p className="whitespace-pre-wrap">
                    <span className="font-medium">Would change my mind: </span>
                    {current.wouldChangeMyMind}
                  </p>
                  {structure && <ThesisStructure thesisId={current.id} state={structure} sellConditions={current.sellConditions} />}
                </div>
              ) : (
                <p className="text-sm text-muted">Not written yet. Say why you own it and what would change your mind, before the price does it for you.</p>
              )}
              {proposedThesis && <ProposedThesis draft={proposedThesis} />}
              {theses.length > 1 && (
                <details className="text-sm">
                  <summary className="cursor-pointer text-muted">Earlier versions ({theses.length - 1})</summary>
                  <ol className="mt-2 flex flex-col gap-2">
                    {theses.slice(1).map((t) => (
                      <li key={t.id}>
                        <span className="text-xs text-muted">
                          Version {t.versionNumber} · {fullDate(t.createdAt.toISOString().slice(0, 10))}
                        </span>
                        <p className="whitespace-pre-wrap">{t.statement}</p>
                        <p className="whitespace-pre-wrap text-muted">Would change my mind: {t.wouldChangeMyMind}</p>
                      </li>
                    ))}
                  </ol>
                </details>
              )}
              <Fold summary={current ? "Change your reasons" : "Write your reasons"}>
            <ThesisForm
                links={links}
                pillars={pillarsToFields(structure?.pillars.map((p) => p.pillar) ?? [])}
                metrics={THESIS_METRICS.map((m) => ({ code: m.code, label: m.label, measure: m.measure }))}
                sellConditions={current?.sellConditions ?? ""}
                conviction={current?.conviction ? String(current.conviction) : ""}
              />
            </Fold>
            </section>

            <section aria-labelledby="decisions" className="flex flex-col gap-3">
              <h2 id="decisions" className="text-lg font-semibold">
                Decisions
              </h2>
              {decisions.length === 0 ? (
                <p className="text-sm text-muted">No decisions recorded.</p>
              ) : (
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">Decisions, newest first</caption>
                  <thead className="text-muted">
                    <tr>
                      <th className="py-1 pr-3 font-normal">Date</th>
                      <th className="py-1 pr-3 font-normal">Decision</th>
                      <th className="py-1 pr-3 font-normal">Reasons</th>
                      <th className="py-1 font-normal">Relied on</th>
                    </tr>
                  </thead>
                  <tbody>
                    {decisions.map((d) => (
                      <tr key={d.id} className="border-t border-border align-top">
                        <td className="py-1 pr-3 whitespace-nowrap">{fullDate(d.decidedOn)}</td>
                        <td className="py-1 pr-3">{ACTION_LABELS[d.action]}</td>
                        <td className="py-1 pr-3 whitespace-pre-wrap">
                          {d.reasons}
                          {d.changedByOrion && <span className="mt-1 block text-xs text-muted">Orion changed this: {d.changedByOrion}</span>}
                          {d.gateOverrideReason && <span className="mt-1 block text-xs text-muted">Buy checks overridden: {d.gateOverrideReason}</span>}
                        </td>
                        <td className="py-1 text-muted">
                          {versionLabel(d.researchVersionId)}
                          {d.thesisId ? ` thesis v${theses.find((t) => t.id === d.thesisId)?.versionNumber ?? "?"}` : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <Fold summary="Record a decision">
              <DecisionForm links={links} thesisId={current?.id ?? null} today={today} />
            </Fold>
            </section>

            <section aria-labelledby="notes" className="flex flex-col gap-3">
              <h2 id="notes" className="text-lg font-semibold">
                Notes
              </h2>
              <ul className="flex flex-col gap-2 text-sm">
                {notes.map((n) => (
                  <li key={n.id} className="flex items-start justify-between gap-3 border-t border-border pt-2">
                    <div>
                      <span className="text-xs text-muted">{fullDate(n.createdAt.toISOString().slice(0, 10))}</span>
                      <p className="whitespace-pre-wrap">{n.body}</p>
                    </div>
                    <form action={deleteNoteAction}>
                      <input type="hidden" name="noteId" value={n.id} />
                      <DeleteButton what="this note" />
                    </form>
                  </li>
                ))}
              </ul>
              <NoteForm securityId={securityId} />
            </section>

          <IdeaSection db={db} userId={user.id} securityId={securityId} today={today} />
          <BiasSection db={db} userId={user.id} securityId={securityId} today={today} />
        </>
      )}
    </article>
  );
}

/** Jump links to the sections of a long part (each section's heading id). */
function OnThisPage({ sections }: { sections: readonly (readonly [CompanySection, string])[] }) {
  return (
    <nav aria-label="On this page" className="flex flex-wrap gap-x-4 text-sm">
      {sections.map(([id, label]) => (
        <a key={id} href={`#${id}`} className="inline-flex min-h-8 items-center font-semibold text-accent">
          {label}
        </a>
      ))}
    </nav>
  );
}

function ValuationLink({ securityId }: { securityId: string }) {
  return (
    <List label="Valuation">
      <LinkRow href={`/valuation?security=${securityId}`} title="Valuation" detail="What Orion thinks it is worth, and why" />
    </List>
  );
}
