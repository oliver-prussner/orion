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
import { QuartersSection } from "./quarters-section";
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
import { COMPANY_PARTS, companyPartHref, parseCompanyPart } from "@/lib/company-links";
import { CompanyWaiting } from "@/lib/ui/company-glide";
import { fullDate, savedDay, shortDate } from "@/lib/ui/dates";
import { DeleteButton } from "@/lib/ui/delete-button";
import { Folded } from "@/lib/ui/folded";
import { Empty, Fold, Halves, LinkRow, Section, TabBar, Topics } from "@/lib/ui/kit";
import { CompanyHeader, CompanyOverview, PriceRight, reasonsTitle } from "./company-overview";
import { OpenPart } from "./open-part";
import { requireUserDb } from "@/core/auth/require-user-db";

/**
 * Everything Orion holds on one security's research (issue #43): research
 * versions, the current thesis and its history, the decisions log and notes.
 * Holdings and watchlist items link here by security id.
 */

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
  const query = await searchParams;
  const part = parseCompanyPart(query.show);
  // From "Why did you buy…?" on Today: a trade already made, to write the reasons for (D-203).
  const trade = z.object({ decided: z.enum(["buy", "sell", "hold"]), on: z.iso.date() }).safeParse(query);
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
    publishedVersionLabel: published ? `accepted research v${published.versionNumber} (as of ${fullDate(published.asOf)})` : null,
  };
  const checks = current ? latestChecks?.get(current.id) : undefined;
  const structure = current ? thesisState(current.pillars, checks) : null;
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const reasons = part === "notes" ? await reasonsTitle(db, user.id, securityId, today) : "";
  const versionLabel = (id: string | null) => {
    const v = versions.find((x) => x.id === id);
    return v ? (
      <Link href={`/research/${v.id}`} className="underline">
        research v{v.versionNumber}
      </Link>
    ) : null;
  };

  return (
    <article className="flex flex-col gap-7">
      <OpenPart securityId={securityId} part={part} />
      <CompanyHeader db={db} userId={user.id} security={security} name={report?.security.name ?? security.name} today={today} />
      <TabBar label="Parts of this company" tabs={COMPANY_PARTS.map((p) => ({ href: companyPartHref(securityId, p.id), label: p.label, current: p.id === part }))} />

      {part === "overview" && (
        <CompanyOverview
          db={db}
          userId={user.id}
          securityId={securityId}
          code={`${security.exchangeCode}:${security.ticker}`}
          today={today}
          published={published}
          draft={versions[0]?.status === "draft" ? versions[0] : null}
          thesis={current && { statement: current.statement, health: structure?.health ?? null }}
          thesisProposed={proposedThesis !== undefined}
        />
      )}

      {part === "research" && (
        <Halves flush>
          <>
          <Section title="The case for it" id="research">
            {versions.length === 0 ? (
              <Empty>
                No research yet. Make instructions and import a file on the{" "}
                <Link href="/research" className="underline">
                  Research page
                </Link>
                .
              </Empty>
            ) : (
              <Folded
                label="Research reports"
                shown={1}
                items={versions.map((v) => (
                  <LinkRow
                    key={v.id}
                    href={`/research/${v.id}`}
                    title={`Research version ${v.versionNumber}`}
                    detail={`${v.status === "published" ? `Accepted ${shortDate(savedDay(v.publishedAt!), today)}` : "Draft, waiting for you to read it"}${v.reviewDueOn ? ` · review by ${shortDate(v.reviewDueOn, today)}` : ""}`}
                  />
                ))}
              />
            )}
          </Section>

          <Section title="The case against it" id="bear-case">
            <div className="flex flex-col gap-3">
              {bearCases.length > 0 && (
                <Folded
                  label="Cases against"
                  shown={1}
                  items={bearCases.map((b) => (
                    <LinkRow
                      key={b.id}
                      href={`/research/bear-case/${b.id}`}
                      title={VERDICT_LABELS[b.verdict]}
                      detail={`Version ${b.versionNumber}, ${b.status === "published" ? `accepted ${shortDate(savedDay(b.publishedAt!), today)}` : "draft, waiting for you"}${
                        debates.has(b.id) ? ` · debate: ${debates.get(b.id)!.unansweredCount} unanswered, ${debates.get(b.id)!.partlyAnsweredCount} partly answered` : ""
                      }`}
                    />
                  ))}
                />
              )}
              <Fold summary={bearCases.length === 0 ? "Get a case against" : "Get a new case against"}>
                <p className="mb-4 text-sm text-muted">
                  Written in a separate Claude chat that has not seen your research. A buy needs one you accepted from the last {bearCaseMaxAge} days
                  {policy?.bearCaseMaxAgeDays ? ` (investment policy v${policy.versionNumber})` : ""}.
                </p>
                <BearCaseInstructionsForm securityId={securityId} />
                <BearCaseImportForm securityId={securityId} />
              </Fold>
            </div>
          </Section>

          <TimelineSection db={db} userId={user.id} securityId={securityId} today={today} />
          </>
          <>
          <Section title="About the business">
            <Topics>
              <QuartersSection db={db} securityId={securityId} />
              <CredibilitySection db={db} userId={user.id} securityId={securityId} today={today} />
              <RelationshipsSection db={db} userId={user.id} securityId={securityId} label={`${security.exchangeCode}:${security.ticker}`} today={today} />
              <CashFlowSection db={db} userId={user.id} securityId={securityId} currency={security.currency} today={today} />
            </Topics>
          </Section>

          <Section title="How closely Orion follows it" id="coverage">
            <CoverageLine securityId={securityId} coverage={coverage} />
          </Section>
          </>
        </Halves>
      )}

      {part === "value" && (
        <Halves flush>
          <>
          <PriceRight db={db} userId={user.id} securityId={securityId} today={today} title="What it is worth" />
          <PriceSection db={db} userId={user.id} security={security} today={today} />
          </>
          <>
          <Section title="Track record">
            <Topics>
            <RetrospectiveSection
              db={db}
              userId={user.id}
              securityId={securityId}
              currency={security.currency}
              today={today}
              decisions={decisions.map((d) => ({ id: d.id, label: `${ACTION_LABELS[d.action]} on ${fullDate(d.decidedOn)}` }))}
            />
            <PredictionsSection db={db} userId={user.id} securityId={securityId} />
            </Topics>
          </Section>
          </>
        </Halves>
      )}

      {part === "scores" && <ScoresSection db={db} userId={user.id} securityId={securityId} />}

      {part === "notes" && (
        <Halves flush>
          <>
            <section aria-labelledby="thesis" className="flex flex-col gap-3">
              <h2 id="thesis" className="text-lg font-semibold">
                {reasons}
              </h2>
              {current ? (
                <div className="flex flex-col gap-1 card p-4 text-sm">
                  <p className="text-xs text-muted">
                    Version {current.versionNumber} · {fullDate(savedDay(current.createdAt))}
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
                <p className="text-sm text-muted">Not written yet. Say why, and what would change your mind, before the price does it for you.</p>
              )}
              {proposedThesis && <ProposedThesis draft={proposedThesis} />}
              {theses.length > 1 && (
                <details className="text-sm">
                  <summary className="flex min-h-11 cursor-pointer items-center text-muted">Earlier versions ({theses.length - 1})</summary>
                  <ol className="mt-2 flex flex-col gap-2">
                    {theses.slice(1).map((t) => (
                      <li key={t.id}>
                        <span className="text-xs text-muted">
                          Version {t.versionNumber} · {fullDate(savedDay(t.createdAt))}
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
                statement={current?.statement ?? ""}
                wouldChangeMyMind={current?.wouldChangeMyMind ?? ""}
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
                <Folded
                  label="Decisions, newest first"
                  shown={3}
                  items={decisions.map((d) => {
                    const thesisVersion = theses.find((t) => t.id === d.thesisId)?.versionNumber;
                    return (
                      <li key={d.id} className="flex flex-col gap-1 py-3 text-[0.9375rem] leading-snug">
                        <span className="flex items-baseline justify-between gap-3">
                          <span className="font-semibold">{ACTION_LABELS[d.action]}</span>
                          <span className="shrink-0 text-sm text-muted">{fullDate(d.decidedOn)}</span>
                        </span>
                        <span className="whitespace-pre-wrap">{d.reasons}</span>
                        {d.changedByOrion && <span className="text-sm text-muted">Orion changed this: {d.changedByOrion}</span>}
                        {d.gateOverrideReason && <span className="text-sm text-muted">Buy checks overridden: {d.gateOverrideReason}</span>}
                        {(d.researchVersionId || d.thesisId) && (
                          <span className="text-sm text-muted">
                            Relied on {versionLabel(d.researchVersionId)}
                            {d.researchVersionId && d.thesisId && " and "}
                            {d.thesisId && `reasons version ${thesisVersion ?? "?"}`}
                          </span>
                        )}
                      </li>
                    );
                  })}
                />
              )}
              <Fold summary="Record a decision" id="record-decision" open={trade.success}>
              <DecisionForm links={links} thesisId={current?.id ?? null} today={trade.success ? trade.data.on : today} action={trade.success ? trade.data.decided : undefined} />
            </Fold>
            </section>

            </>
          <>
          <section aria-labelledby="notes" className="flex flex-col gap-3">
              <h2 id="notes" className="text-lg font-semibold">
                Notes
              </h2>
              {notes.length > 0 && (
              <ul className="flex flex-col gap-2 text-sm">
                {notes.map((n) => (
                  <li key={n.id} className="flex items-start justify-between gap-3 border-t border-border pt-2">
                    <div>
                      <span className="text-xs text-muted">{fullDate(savedDay(n.createdAt))}</span>
                      <p className="whitespace-pre-wrap">{n.body}</p>
                    </div>
                    <form action={deleteNoteAction}>
                      <input type="hidden" name="noteId" value={n.id} />
                      <DeleteButton what="this note" />
                    </form>
                  </li>
                ))}
              </ul>
              )}
              {notes.length === 0 && <p className="text-sm text-muted">No notes yet.</p>}
              <Fold summary="Add a note">
                <NoteForm securityId={securityId} />
              </Fold>
            </section>

          <Section title="Check your thinking">
            <Topics>
          <IdeaSection db={db} userId={user.id} securityId={securityId} today={today} />
          <BiasSection db={db} userId={user.id} securityId={securityId} today={today} />
            </Topics>
          </Section>
          </>
        </Halves>
      )}
    </article>
  );
}
