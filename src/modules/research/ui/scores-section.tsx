import { loadPromisesKept, PROMISES_KEPT } from "@/core/research/promise-metric";
import { datesInWords, fullDate, savedDay } from "@/lib/ui/dates";
import { Empty, Fold, Halves, Section, Unfolds } from "@/lib/ui/kit";
import { ShareBar } from "@/lib/ui/share-bar";
import Link from "next/link";
import { shownScore } from "@/core/research/opportunity-ranking";
import type { Db } from "@/core/db/client";
import { loadProposedScores } from "@/core/research/proposed-scores";
import { scoreRunsRepository, type ScoreRun } from "@/core/db/repositories/score-runs";
import { dateInTimeZone } from "@/core/finance";
import { OPPORTUNITY_MEASURED_KEYS } from "@/core/research/opportunity-inputs";
import { loadCompanyEvidence } from "@/core/research/evidence-gaps-load";
import { loadPickPrice, type CompanyPickPrice } from "@/core/research/pick-price";
import { judgedOn, SCORE_REFRESH_TRIGGER } from "@/core/research/opportunity-refresh";
import { describeOpportunityTemplate, loadOpportunityFacts } from "@/core/research/opportunity-score";
import { describeTemplate, latestAnnualRevenue, QUALITY_TEMPLATES, suggestQualityTemplate } from "@/core/research/quality-score";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { scoreDraftsRepository, type ScoreDraft } from "@/core/db/repositories/score-drafts";
import { factorValue } from "@/core/research/factor-value";
import { factorName, gapReason, measuredReason, withoutClaimMarks } from "@/core/research/factor-words";
import { verdictTitle } from "@/core/research/opportunity-words";
import { proposalFormValues } from "@/core/research/score-templates";
import { discardScoreDraftAction } from "./score-actions";
import { EvidenceGaps } from "./evidence-gaps";
import { PickPriceLine } from "./pick-price-line";
import { QualityScoreForm, type ScoreFormDefaults } from "./score-form";

const STATUS_LABELS: Record<string, string> = { measured: "Measured", judged: "Your judgement", stale: "Out of date", missing: "Not known yet" };

/** Starting form values from the latest run of each template, so re-scoring changes only what moved. */
function defaultsFrom(runs: readonly ScoreRun[]): ScoreFormDefaults {
  const out: ScoreFormDefaults = {};
  for (const run of [...runs].reverse()) {
    const d: Record<string, string> = {};
    for (const [key, input] of Object.entries(run.inputs)) {
      if (input.kind === "rubric") {
        d[`score.${key}`] = String(input.score);
        d[`reason.${key}`] = input.reason;
      } else if (input.source !== "Stored annual statements" && !(run.kind === "opportunity" && OPPORTUNITY_MEASURED_KEYS.has(key))) {
        d[`value.${key}`] = input.value;
        d[`source.${key}`] = input.source;
        d[`category.${key}`] = String(input.category);
      }
    }
    out[run.templateId] = d;
  }
  return out;
}

/** One score: the number, what it means, then a bar for each part it is made of. A part opens to the factors behind it. */
function ScoreCard({ title, id, asks, run, previous, pick, draft }: { title: string; id: string; asks: string; run: ScoreRun | undefined; previous: ScoreRun | undefined; pick?: CompanyPickPrice | null; draft: ScoreRun | null }) {
  if (!run && draft) return <DraftCard securityId={draft.securityId} title={title} id={id} asks={asks} draft={draft} />;
  if (!run)
    return (
      <Section title={title} id={id}>
        <Empty>{asks} Not scored yet.</Empty>
      </Section>
    );
  const shown = shownScore(run);
  const before = shownScore(previous);
  const capped = run.verdict?.capped ?? false;
  const change = shown && before ? shown.minus(before) : null;
  const pillar = (key: string) => run.pillars.find((p) => p.key === key)?.label ?? key;
  return (
    <Section title={title} id={id}>
      <div className="flex flex-col gap-3">
        <div className="card flex flex-col gap-2 p-4 text-[0.9375rem]">
          <p className="text-sm text-muted">{asks}</p>
          {shown ? (
            <p className="figure-lg text-[2.375rem] leading-tight font-semibold">
              {shown.toFixed(1)} <span className="unit">of 100</span>
            </p>
          ) : (
            <p className="text-xl font-semibold">Not enough evidence for a score yet</p>
          )}
          {run.verdict && run.verdict.action !== "insufficient_evidence" && <p className="font-semibold">{verdictTitle(run.verdict)}</p>}
          {run.verdict && run.verdict.action !== "insufficient_evidence" && run.verdict.reasons.length > 0 && <p className="text-muted">{datesInWords(run.verdict.reasons.join(" "), run.asOf)}</p>}
          {run.total && run.verdict?.action === "insufficient_evidence" && (
            <>
              <p className="font-semibold">No verdict yet</p>
              <p className="text-muted">The quality score above does not have enough evidence, so Orion can&apos;t say if this is a buy.</p>
            </>
          )}
          <p className="text-sm text-muted">
            {capped && run.total ? `The parts below add up to ${run.total.toFixed(1)}, which could be anywhere from` : run.total ? "Could be anywhere from" : "Somewhere from"} {run.low.toFixed(0)} to {run.high.toFixed(0)}, with {run.coverage.times(100).toFixed(0)}% of it backed by evidence
            {change && !change.isZero() ? `. ${change.greaterThan(0) ? "Up" : "Down"} ${change.abs().toFixed(1)} since ${fullDate(previous!.asOf)}` : ""}.
          </p>
          {draft?.total && (
            <p className="text-sm text-muted">
              The draft waiting for you would make it <span className="figure text-foreground">{shownScore(draft)!.toFixed(1)}</span>.
            </p>
          )}
          {pick && run.total && run.verdict?.action !== "insufficient_evidence" && (
            <div className="border-t border-border pt-3">
              <PickPriceLine pick={pick} said={run.verdict?.reasons} />
            </div>
          )}
        </div>
        <ul aria-label={`${title}, part by part`} className="card divide-y divide-border px-4">
          {run.pillars.map((p) => (
            <Pillar key={p.key} pillar={p} run={run} />
          ))}
        </ul>
        <p className="px-1 text-sm text-muted">
          Strongest: {lowerFirst(pillar(run.strongest))}. Weakest: {lowerFirst(pillar(run.weakest))}. Scored {fullDate(run.asOf)}, confidence {run.grade} on a scale of A to D.
          {run.trigger === SCORE_REFRESH_TRIGGER && ` Orion worked this out again with the latest ${run.kind === "quality" ? "accounts" : "price, valuation and quality score"}. Your judgements are from ${fullDate(judgedOn(run))}.`}
        </p>
      </div>
    </Section>
  );
}

/** What Claude's draft would score, laid out like a saved score, before ollie has saved any. */
function DraftCard({ securityId, title, id, asks, draft }: { securityId: string; title: string; id: string; asks: string; draft: ScoreRun }) {
  return (
    <Section title={title} id={id}>
      <div className="flex flex-col gap-3">
        <div className="card flex flex-col gap-2 p-4 text-[0.9375rem]">
          <p className="text-sm text-muted">{asks}</p>
          {draft.total ? (
            <p className="figure-lg text-[2.375rem] leading-tight font-semibold">
              {shownScore(draft)!.toFixed(1)} <span className="unit">of 100</span>
            </p>
          ) : (
            <p className="text-xl font-semibold">Not enough evidence for a score yet</p>
          )}
          <p className="font-semibold">Draft. It counts once you accept it.</p>
          <p className="text-sm text-muted">
            {draft.total ? "Could be anywhere from" : "Somewhere from"} {draft.low.toFixed(0)} to {draft.high.toFixed(0)}, with {draft.coverage.times(100).toFixed(0)}% of it backed by evidence.
          </p>
          <Link href={`/research/waiting#company-${securityId}`} className="-mb-2.5 inline-flex min-h-11 items-center font-semibold text-accent">
            Check what Claude prepared
          </Link>
        </div>
        <ul aria-label={`${title}, part by part`} className="card divide-y divide-border px-4">
          {draft.pillars.map((p) => (
            <Pillar key={p.key} pillar={p} run={draft} drafted />
          ))}
        </ul>
      </div>
    </Section>
  );
}

/** A form field with its plain name. */
const named = <T extends { readonly key: string; readonly label: string }>(f: T): T => ({ ...f, label: factorName(f.key, f.label) });

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function Pillar({ pillar: p, run, drafted = false }: { pillar: ScoreRun["pillars"][number]; run: ScoreRun; drafted?: boolean }) {
  const points = Number(p.points);
  const share = (points / Number(p.weight)) * 100;
  const unknown = p.subFactors.filter((f) => f.status === "missing").length;
  return (
    <li>
      <details className="group/topic">
        <summary className="block py-3">
          <ShareBar label={<span className="font-semibold">{p.label}</span>} 
            value={
              <>
                {points.toFixed(1)} <span className="font-sans text-muted">of {p.weight}</span>
              </>
            }
            // Nothing known: a pale bar, because the points are only the middle Orion assumes.
            share={unknown === p.subFactors.length ? 0 : share}
            was={unknown === p.subFactors.length ? share : undefined}
          />
          <span className="mt-1 flex items-center justify-between gap-3 text-[0.84375rem] text-muted">
            {unknown === 0
              ? p.subFactors.length === 1
                ? "The one fact is known"
                : p.subFactors.length === 2
                  ? "Both facts known"
                  : `All ${p.subFactors.length} facts known`
              : unknown === p.subFactors.length
                ? "Nothing known yet, so counted as average"
                : `${p.subFactors.length - unknown} of ${p.subFactors.length} facts known`}
            <Unfolds />
          </span>
        </summary>
        <ul className="flex flex-col gap-3 pb-4 text-sm">
          {p.subFactors.map((f) => {
            const input = run.inputs[f.key];
            return (
              <li key={f.key} className="border-l-2 border-border pl-3">
                <span className="flex items-baseline justify-between gap-3">
                  <span>{factorName(f.key, f.label)}</span>
                  <span className={`shrink-0 ${f.status === "missing" ? "text-muted" : "figure"}`}>{f.status === "missing" ? STATUS_LABELS.missing : `${Number(f.score).toFixed(1)} of 10`}</span>
                </span>
                {f.status !== "missing" && (
                  <span className="mt-0.5 block text-muted">
                    {drafted && f.status === "judged" ? "Claude's judgement" : (STATUS_LABELS[f.status] ?? f.status)}
                    {input?.kind === "rubric" ? `: ${datesInWords(withoutClaimMarks(input.reason), run.asOf)}` : input ? `: ${factorValue(f.key, input.value)}${input.period ? ` (${input.period})` : ""}. ${datesInWords(measuredReason(input.source), run.asOf)}` : ""}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </details>
    </li>
  );
}

/** Form values with a connector draft's proposals in place of its template's last run. */
function withDraft(defaults: ScoreFormDefaults, draft: ScoreDraft | undefined): ScoreFormDefaults {
  return draft ? { ...defaults, [draft.templateId]: proposalFormValues(draft) } : defaults;
}

function DraftNote({ draft }: { draft: ScoreDraft | undefined }) {
  if (!draft) return null;
  const given = Object.keys(draft.judgements).length + Object.keys(draft.metrics).length;
  return (
    <div role="note" aria-label="Proposed score" className="flex flex-col gap-1 card p-3 text-sm">
      <p>
        <span className="font-medium">Proposed by {draft.source}</span> on {fullDate(savedDay(draft.createdAt))}: {given} {given === 1 ? "factor" : "factors"} filled in below. Check each one, change
        what you disagree with and save the score as your own, or discard the proposal.
      </p>
      {draft.notes && <p className="text-muted">{draft.notes}</p>}
      <form action={discardScoreDraftAction}>
        <input type="hidden" name="draftId" value={draft.id} />
        <button type="submit" className="tap underline">
          Discard the proposal
        </button>
      </form>
    </div>
  );
}

/** Quality and opportunity scores for one security (D-041). */
export async function ScoresSection({ db, userId, securityId }: { db: Db; userId: string; securityId: string }) {
  const repo = scoreRunsRepository(db, userId);
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const [quality, opportunity, drafts, sectors, statements, { facts }, evidence, proposed, promises] = await Promise.all([
    repo.history(securityId, "quality", 10),
    repo.history(securityId, "opportunity", 2),
    scoreDraftsRepository(db, userId).pending(securityId),
    sectorsRepository(db, userId).forSecurities([securityId]),
    financialStatementsRepository(db).listForSecurity(securityId, { periodLength: "annual" }),
    loadOpportunityFacts(db, userId, securityId, today),
    loadCompanyEvidence(db, userId, securityId, today),
    loadProposedScores(db, userId, securityId, today),
    loadPromisesKept(db, userId, [securityId], today),
  ]);
  // Newest pending proposal of each kind; older ones stay listed until discarded or used.
  const qualityDraft = drafts.find((d) => d.kind === "quality");
  const opportunityDraft = drafts.find((d) => d.kind === "opportunity");
  const templates = QUALITY_TEMPLATES.map((t) => describeTemplate(t)).map((t) => ({ id: t.id, label: t.label, fields: t.fields.map((f) => (f.key === PROMISES_KEPT && promises.has(securityId) ? { ...f, automatic: "from Orion's record of what management promised" } : f)).map(named) }));
  // Which quality template fits, from the sector and whether revenue is reported; a suggestion the form can change.
  const suggestion = suggestQualityTemplate(sectors.get(securityId) ?? null, latestAnnualRevenue(statements));
  const suggestedLabel = suggestion ? templates.find((t) => t.id === suggestion.templateId)?.label : undefined;
  const opportunityTemplate = describeOpportunityTemplate();
  const pick = opportunity[0] ? await loadPickPrice(db, userId, securityId, today, opportunity[0]) : null;
  const gaps = Object.entries(facts.gaps);
  const fieldLabel = new Map(opportunityTemplate.fields.map((f) => [f.key, factorName(f.key, f.label)] as const));
  return (
    <section id="scores" aria-label="Scores" className="flex scroll-mt-4 flex-col gap-7">
      <Halves flush>
      <ScoreCard
        title="Quality"
        id="quality-score"
        asks="How good the business is."
        run={quality[0]}
        previous={quality.find((r) => r.templateId === quality[0]?.templateId && r.id !== quality[0]?.id)}
        draft={proposed.runs.quality}
      />
      <ScoreCard title="Opportunity" id="opportunity-score" asks="Whether now is a good time to buy." run={opportunity[0]} previous={opportunity[1]} pick={pick} draft={proposed.runs.opportunity} />
      </Halves>
      <EvidenceGaps securityId={securityId} today={today} scores={[evidence.quality, evidence.opportunity]} />
      <Section title={quality.length === 0 && opportunity.length === 0 ? "Score it" : "Score it again"} id="score-it">
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted">A new score adds to the history. The old one stays.</p>
      <Fold summary={`Score quality${quality.length === 0 ? "" : " again"}${qualityDraft ? " (proposal waiting)" : ""}`}>
        <div className="flex flex-col gap-2">
          <DraftNote draft={qualityDraft} />
          {suggestion && suggestedLabel && (
            <p className="mb-2 text-xs text-muted">
              Suggested template: {suggestedLabel} ({suggestion.why}).{quality[0] && quality[0].templateId !== suggestion.templateId ? " Your last score used another one, so that stays selected." : ""}
            </p>
          )}
          <QualityScoreForm
            securityId={securityId}
            templates={templates}
            defaults={withDraft(defaultsFrom(quality), qualityDraft)}
            initialTemplate={qualityDraft?.templateId ?? quality[0]?.templateId ?? suggestion?.templateId ?? templates[0]!.id}
            draftId={qualityDraft?.id}
          />
        </div>
      </Fold>
      <Fold summary={`Score opportunity${opportunity.length === 0 ? "" : " again"}${opportunityDraft ? " (proposal waiting)" : ""}`}>
        <div className="flex flex-col gap-3">
          <DraftNote draft={opportunityDraft} />
          <p className="text-muted">
            Orion works out {OPPORTUNITY_MEASURED_KEYS.size - gaps.length} of the {OPPORTUNITY_MEASURED_KEYS.size} measured factors from your latest valuation, checked claims, stored
            prices and its own forecast track record when you save; give the judgements below. Choosing &quot;Breaks a policy limit&quot; for portfolio fit blocks a buy-candidate label.
          </p>
          {gaps.length > 0 && (
            <ul aria-label="Factors Orion cannot measure yet" className="list-disc pl-5 text-xs text-muted">
              {gaps.map(([key, why]) => (
                <li key={key}>
                  {fieldLabel.get(key) ?? key}: {datesInWords(gapReason(why), today)}
                </li>
              ))}
            </ul>
          )}
          <QualityScoreForm
            kind="opportunity"
            securityId={securityId}
            templates={[{ id: opportunityTemplate.id, label: opportunityTemplate.label, fields: opportunityTemplate.fields.map(named) }]}
            defaults={withDraft(defaultsFrom(opportunity), opportunityDraft)}
            initialTemplate={opportunityTemplate.id}
            draftId={opportunityDraft?.id}
          />
        </div>
      </Fold>
        </div>
      </Section>
    </section>
  );
}
