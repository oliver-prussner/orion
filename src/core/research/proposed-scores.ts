import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { pricesRepository } from "@/core/db/repositories/prices";
import { researchRepository, type ReportListItem } from "@/core/db/repositories/research";
import { unsavedRun, type ScoreRun } from "@/core/db/repositories/score-runs";
import { scoreDraftsRepository } from "@/core/db/repositories/score-drafts";
import { valuationDraftsRepository, type ValuationDraft } from "@/core/db/repositories/valuation-drafts";
import { ValuationError, type PlainDate, type ScoreResult } from "@/core/finance";
import type { PortfolioDatabase } from "@/core/portfolio";
import { readOpportunity, type OpportunityReading, type ProposedEvidence } from "@/core/research/opportunity-facts";
import { statementsWithDrafts } from "@/core/research/proposed-statements";
import { newestDraft } from "@/core/research/waiting";
import { runValuation } from "@/core/valuation/inputs";
import { buildOpportunityScore } from "@/core/research/opportunity-score";
import { buildQualityScore, QUALITY_TEMPLATES, QualityScoreError } from "@/core/research/quality-score";

/** What a company would score if ollie accepted everything Claude drafted for it. Null where no score is proposed. */
export interface ProposedScores {
  readonly quality: ScoreResult | null;
  readonly opportunity: ScoreResult | null;
  /** The same scores with what is behind them, as saved runs would hold them. */
  readonly runs: { readonly quality: ScoreRun | null; readonly opportunity: ScoreRun | null };
}

const NOTHING: ProposedScores = { quality: null, opportunity: null, runs: { quality: null, opportunity: null } };

/** A draft that no longer fits its template has no score to show; the Scores tab says why. */
function attempt<T>(work: () => T): T | null {
  try {
    return work();
  } catch (error) {
    if (error instanceof QualityScoreError || error instanceof ValuationError || (error instanceof Error && error.name === "ScoringError")) return null;
    throw error;
  }
}

function proposedValuation(draft: ValuationDraft, close: { close: { toString(): string }; date: string; currency: string } | undefined, today: PlainDate): ProposedEvidence["valuation"] {
  const inputs = { ...draft.inputs, ...(close && close.currency === draft.inputs.currency ? { price: close.close.toString(), priceDate: close.date } : {}) };
  return { method: "dcf", versionNumber: 1, asOf: today, currency: inputs.currency, inputs, outputs: runValuation(inputs) };
}

/** What the opportunity score would read if ollie accepted everything drafted for this company. */
export async function proposedOpportunity(db: PortfolioDatabase, userId: string, securityId: string, today: PlainDate, from: { statements: ProposedEvidence["statements"]; quality: ScoreResult | null; versions?: ReportListItem["versions"] }): Promise<OpportunityReading> {
  const [valuations, bears, closes, versions] = await Promise.all([
    valuationDraftsRepository(db, userId).pending(securityId),
    bearCasesRepository(db, userId).list(securityId),
    pricesRepository(db).latestCloses([securityId], today),
    from.versions ?? researchRepository(db, userId).listReports().then((all) => all.find((r) => r.security.id === securityId)?.versions ?? []),
  ]);
  const draft = newestDraft(versions);
  const [valuation] = valuations;
  return readOpportunity(db, userId, securityId, today, {
    // An update to published research needs its own yes, so it does not count here.
    researchVersionId: draft?.first ? draft.draft.id : null,
    valuation: valuation ? attempt(() => proposedValuation(valuation, closes.get(securityId), today)) : null,
    bearCase: bears[0]?.status === "draft" ? bears[0] : null,
    quality: from.quality,
    statements: from.statements,
  });
}

/** Reads one company's waiting drafts, copied accounts included, and scores it as accepting them would (`acceptCase`), saving nothing (D-096). */
export async function loadProposedScores(db: PortfolioDatabase, userId: string, securityId: string, today: PlainDate, report?: Pick<ReportListItem, "versions">): Promise<ProposedScores> {
  const drafts = await scoreDraftsRepository(db, userId).pending(securityId);
  const qualityDraft = drafts.find((d) => d.kind === "quality");
  const opportunityDraft = drafts.find((d) => d.kind === "opportunity");
  if (!qualityDraft && !opportunityDraft) return NOTHING;
  const { statements } = await statementsWithDrafts(db, userId, securityId);
  const template = QUALITY_TEMPLATES.find((t) => t.id === qualityDraft?.templateId);
  const scoredQuality = qualityDraft && template ? attempt(() => buildQualityScore({ template, statements, judgements: qualityDraft.judgements, metrics: qualityDraft.metrics, today })) : null;
  const qualityRun = scoredQuality && unsavedRun(securityId, scoredQuality);
  const quality = scoredQuality?.result ?? null;
  if (!opportunityDraft) return { quality, opportunity: null, runs: { quality: qualityRun, opportunity: null } };
  const { facts, gates } = await proposedOpportunity(db, userId, securityId, today, { statements, quality, versions: report?.versions });
  const opportunity = attempt(() => buildOpportunityScore({ facts, gates, judgements: opportunityDraft.judgements, metrics: opportunityDraft.metrics, today }));
  return { quality, opportunity: opportunity?.result ?? null, runs: { quality: qualityRun, opportunity: opportunity && unsavedRun(securityId, opportunity) } };
}
