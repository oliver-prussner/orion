import { fullDate } from "@/lib/ui/dates";
import type { Db } from "@/core/db/client";
import { scoreRunsRepository, type ScoreRun } from "@/core/db/repositories/score-runs";
import { dateInTimeZone } from "@/core/finance";
import { OPPORTUNITY_MEASURED_KEYS } from "@/core/research/opportunity-inputs";
import { loadPickPrice, type CompanyPickPrice } from "@/core/research/pick-price";
import { judgedOn, SCORE_REFRESH_TRIGGER } from "@/core/research/opportunity-refresh";
import { describeOpportunityTemplate, loadOpportunityFacts } from "../services/opportunity-score";
import { describeTemplate, latestAnnualRevenue, QUALITY_TEMPLATES, suggestQualityTemplate } from "../services/quality-score";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { scoreDraftsRepository, type ScoreDraft } from "@/core/db/repositories/score-drafts";
import { proposalFormValues } from "@/core/research/score-templates";
import { discardScoreDraftAction } from "./score-actions";
import { QualityScoreForm, type ScoreFormDefaults } from "./score-form";

const ACTION_LABELS = {
  buy_candidate: "Buy candidate",
  wait_for_price: "Good company, wait for a better price",
  special_situation: "Special situation",
  not_now: "Not now",
  insufficient_evidence: "Not enough evidence",
} as const;

const STATUS_LABELS: Record<string, string> = { measured: "measured", judged: "judged", stale: "stale", missing: "missing" };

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

/** What the share price would have to do for this company to become one of Orion's picks. */
function PickPriceLine({ pick }: { pick: CompanyPickPrice }) {
  const { result, currency } = pick;
  if (result.kind === "now") return <p>Good enough to be one of Orion&apos;s picks at today&apos;s price.</p>;
  if (result.kind === "at") {
    return (
      <p>
        <span className="font-medium">
          Becomes one of Orion&apos;s picks at about {result.price.toFixed(2)} {currency}
        </span>
        <span className="text-muted">
          {" "}
          · {result.fall.times(100).toFixed(0)}% below the price of {pick.price.toFixed(2)} on {fullDate(pick.priceDate)}, if nothing else changes.
        </span>
      </p>
    );
  }
  return (
    <p className="text-muted">
      A lower price alone would not make this one of Orion&apos;s picks{result.bestScore ? `: the best it scores, down to half today's price, is ${result.bestScore.toFixed(0)} out of 100` : ""}.
      {result.reasons.length > 0 ? ` ${result.reasons.join(" ")}` : ""}
    </p>
  );
}

function ScoreCard({ title, run, previous, pick }: { title: string; run: ScoreRun | undefined; previous: ScoreRun | undefined; pick?: CompanyPickPrice | null }) {
  if (!run) return null;
  const labels = new Map(run.pillars.flatMap((p) => p.subFactors.map((f) => [f.key, f.label] as const)));
  const measured = run.kind === "opportunity" ? Object.entries(run.inputs).filter(([key, input]) => input.kind === "metric" && OPPORTUNITY_MEASURED_KEYS.has(key)) : [];
  const change = run.total && previous?.total ? run.total.minus(previous.total) : null;
  return (
    <div className="flex flex-col gap-2 card p-4 text-sm">
      <p className="text-xs text-muted">
        {title} · {run.templateId} v{run.templateVersion} · as of {fullDate(run.asOf)}
      </p>
      <p className="text-2xl font-semibold">
        {run.total ? `${run.total.toFixed(1)} / 100` : "No total"} <span className="text-base font-normal text-muted">grade {run.grade}</span>
      </p>
      <p className="text-muted">
        Range {run.low.toFixed(1)} to {run.high.toFixed(1)} · {run.coverage.times(100).toFixed(0)}% of points backed by current evidence
        {change && !change.isZero() ? ` · ${change.greaterThan(0) ? "up" : "down"} ${change.abs().toFixed(1)} since ${previous!.asOf}` : ""}
      </p>
      {run.trigger === SCORE_REFRESH_TRIGGER && <p className="text-muted">Orion worked this out again with the latest price, valuation and quality score. Your judgements are from {judgedOn(run)}.</p>}
      {run.verdict && (
        <p>
          <span className="font-medium">{ACTION_LABELS[run.verdict.action]}</span>
          {run.verdict.reasons.length > 0 && <span className="text-muted"> · {run.verdict.reasons.join(" ")}</span>}
        </p>
      )}
      {pick && <PickPriceLine pick={pick} />}
      <table className="w-full text-left">
        <caption className="sr-only">{title} by pillar</caption>
        <thead className="text-muted">
          <tr>
            <th className="py-1 pr-3 font-normal">Pillar</th>
            <th className="py-1 pr-3 font-normal">Points</th>
            <th className="py-1 font-normal">Factors</th>
          </tr>
        </thead>
        <tbody>
          {run.pillars.map((p) => (
            <tr key={p.key} className="border-t border-border align-top">
              <td className="py-1 pr-3">{p.label}</td>
              <td className="py-1 pr-3 whitespace-nowrap">
                {Number(p.points).toFixed(1)} of {p.weight}
              </td>
              <td className="py-1 text-muted">{p.subFactors.map((f) => `${f.label} ${Number(f.score).toFixed(1)} (${STATUS_LABELS[f.status] ?? f.status})`).join("; ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {measured.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted">How Orion measured {measured.length === 1 ? "one factor" : `${measured.length} factors`}</summary>
          <ul className="mt-1 flex list-disc flex-col gap-1 pl-5">
            {measured.map(([key, input]) => (
              <li key={key}>
                <span className="font-medium">{labels.get(key) ?? key}</span>: {input.kind === "metric" ? toFixedText(input.value) : ""}. {input.source}
              </li>
            ))}
          </ul>
        </details>
      )}
      {run.missing.length > 0 && <p className="text-xs text-muted">Missing: {run.missing.length} factors. Strongest pillar: {run.strongest}; weakest: {run.weakest}.</p>}
    </div>
  );
}

/** A stored decimal string to four places at most, for the measured-factor list. */
function toFixedText(value: string): string {
  const n = Number(value);
  return Number.isFinite(n) ? String(Math.round(n * 10_000) / 10_000) : value;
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
        <span className="font-medium">Proposed by {draft.source}</span> on {fullDate(draft.createdAt.toISOString().slice(0, 10))}: {given} {given === 1 ? "factor" : "factors"} filled in below. Check each one, change
        what you disagree with and save the score as your own, or discard the proposal.
      </p>
      {draft.notes && <p className="text-muted">{draft.notes}</p>}
      <form action={discardScoreDraftAction}>
        <input type="hidden" name="draftId" value={draft.id} />
        <button type="submit" className="underline">
          Discard the proposal
        </button>
      </form>
    </div>
  );
}

/** Quality and opportunity scores for one security (D-041). */
export async function ScoresSection({ db, userId, securityId }: { db: Db; userId: string; securityId: string }) {
  const repo = scoreRunsRepository(db, userId);
  const [quality, opportunity, drafts] = await Promise.all([repo.history(securityId, "quality", 10), repo.history(securityId, "opportunity", 2), scoreDraftsRepository(db, userId).pending(securityId)]);
  // Newest pending proposal of each kind; older ones stay listed until discarded or used.
  const qualityDraft = drafts.find((d) => d.kind === "quality");
  const opportunityDraft = drafts.find((d) => d.kind === "opportunity");
  const templates = QUALITY_TEMPLATES.map((t) => describeTemplate(t)).map((t) => ({ id: t.id, label: t.label, fields: t.fields }));
  // Which quality template fits, from the sector and whether revenue is reported; a suggestion the form can change.
  const [sectors, statements] = await Promise.all([sectorsRepository(db, userId).forSecurities([securityId]), financialStatementsRepository(db).listForSecurity(securityId, { periodLength: "annual" })]);
  const suggestion = suggestQualityTemplate(sectors.get(securityId) ?? null, latestAnnualRevenue(statements));
  const suggestedLabel = suggestion ? templates.find((t) => t.id === suggestion.templateId)?.label : undefined;
  const opportunityTemplate = describeOpportunityTemplate();
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const [{ facts }, pick] = await Promise.all([loadOpportunityFacts(db, userId, securityId, today), opportunity[0] ? loadPickPrice(db, userId, securityId, today, opportunity[0]) : null]);
  const gaps = Object.entries(facts.gaps);
  const fieldLabel = new Map(opportunityTemplate.fields.map((f) => [f.key, f.label] as const));
  return (
    <section aria-labelledby="scores" className="flex flex-col gap-3">
      <h2 id="scores" className="text-lg font-semibold">
        Scores
      </h2>
      <p className="text-sm text-muted">
        Quality asks how good the business is; opportunity asks whether the price is right now. Each is out of 100 with a range and a confidence grade (A to D; D gives no total). A
        new score adds to the history and never overwrites an old one.
      </p>
      {quality.length === 0 && opportunity.length === 0 && <p className="text-sm text-muted">No scores yet.</p>}
      <ScoreCard title="Quality" run={quality[0]} previous={quality.find((r) => r.templateId === quality[0]?.templateId && r.id !== quality[0]?.id)} />
      <ScoreCard title="Opportunity" run={opportunity[0]} previous={opportunity[1]} pick={pick} />
      <details className="text-sm">
        <summary className="cursor-pointer">
          {quality.length === 0 ? "Score quality" : "Score quality again"}
          {qualityDraft ? " (proposal waiting)" : ""}
        </summary>
        <div className="mt-3 flex flex-col gap-2">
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
      </details>
      <details className="text-sm">
        <summary className="cursor-pointer">
          {opportunity.length === 0 ? "Score opportunity" : "Score opportunity again"}
          {opportunityDraft ? " (proposal waiting)" : ""}
        </summary>
        <div className="mt-3 flex flex-col gap-3">
          <DraftNote draft={opportunityDraft} />
          <p className="text-muted">
            Orion works out {OPPORTUNITY_MEASURED_KEYS.size - gaps.length} of the {OPPORTUNITY_MEASURED_KEYS.size} measured factors from your latest valuation, stored prices and its
            own forecast track record when you save; give the judgements below. Choosing &quot;Breaks a policy limit&quot; for portfolio fit blocks a buy-candidate label.
          </p>
          {gaps.length > 0 && (
            <ul aria-label="Factors Orion cannot measure yet" className="list-disc pl-5 text-xs text-muted">
              {gaps.map(([key, why]) => (
                <li key={key}>
                  {fieldLabel.get(key) ?? key}: {why}
                </li>
              ))}
            </ul>
          )}
          <QualityScoreForm
            kind="opportunity"
            securityId={securityId}
            templates={[{ id: opportunityTemplate.id, label: opportunityTemplate.label, fields: opportunityTemplate.fields }]}
            defaults={withDraft(defaultsFrom(opportunity), opportunityDraft)}
            initialTemplate={opportunityTemplate.id}
            draftId={opportunityDraft?.id}
          />
        </div>
      </details>
    </section>
  );
}
