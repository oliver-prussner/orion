import { loadPromisesKept } from "@/core/research/promise-metric";
import type { PortfolioDatabase } from "@/core/portfolio";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { scoreDraftsRepository, type ScoreDraft } from "@/core/db/repositories/score-drafts";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import type { PlainDate } from "@/core/finance";
import { refreshCompanyScores, refreshOpportunityScore } from "@/core/research/opportunity-refresh";
import { buildOpportunityScore, loadOpportunityFacts } from "@/core/research/opportunity-score";
import { buildQualityScore, QUALITY_TEMPLATES, QualityScoreError, type Judgement, type ManualMetric } from "@/core/research/quality-score";

/**
 * The opportunity verdict reads the quality score, so a new quality score works
 * it out again (D-073). A problem here never undoes the saved quality score: it
 * is logged and the daily refresh tries again.
 */
export async function refreshAfterQuality(db: PortfolioDatabase, userId: string, securityId: string, today: PlainDate): Promise<void> {
  try {
    await refreshOpportunityScore(db, userId, securityId, today);
  } catch (error) {
    console.error("Opportunity score not refreshed after a new quality score", error);
  }
}

/**
 * New accounts can fill figures a saved score lacked, so importing them works
 * the company's scores out again (D-086). As above, a problem here never undoes the import.
 */
export async function refreshAfterStatements(db: PortfolioDatabase, userId: string, securityIds: Iterable<string>, today: PlainDate): Promise<void> {
  for (const securityId of new Set(securityIds)) {
    try {
      await refreshCompanyScores(db, userId, securityId, today);
    } catch (error) {
      console.error("Scores not refreshed after new accounts", error);
    }
  }
}

/**
 * Saves one proposed score as the user's own, exactly as proposed, computed the
 * way the score form computes it with Orion's own measured factors. Returns
 * null when saved, or why it could not be; the draft then stays waiting.
 */
export async function saveScoreDraft(db: PortfolioDatabase, userId: string, draft: ScoreDraft, today: PlainDate): Promise<string | null> {
  const runs = scoreRunsRepository(db, userId);
  const judgements: Record<string, Judgement> = { ...draft.judgements };
  const metrics: Record<string, ManualMetric> = { ...draft.metrics };
  try {
    let runId: string;
    if (draft.kind === "quality") {
      const template = QUALITY_TEMPLATES.find((t) => t.id === draft.templateId);
      if (!template) return "Its score template no longer exists.";
      const statements = await financialStatementsRepository(db).listForSecurity(draft.securityId, { periodLength: "annual" });
      const promises = (await loadPromisesKept(db, userId, [draft.securityId], today)).get(draft.securityId);
      const { result, inputs } = buildQualityScore({ template, statements, judgements, metrics, promises, today });
      runId = (await runs.record({ securityId: draft.securityId, result, inputs, trigger: "user" })).id;
    } else {
      const { facts, gates } = await loadOpportunityFacts(db, userId, draft.securityId, today);
      const { result, inputs, verdict } = buildOpportunityScore({ facts, judgements, metrics, gates, today });
      runId = (await runs.record({ securityId: draft.securityId, result, inputs, verdict, trigger: "user" })).id;
    }
    await scoreDraftsRepository(db, userId).markUsed(draft.id, runId);
    if (draft.kind === "quality") await refreshAfterQuality(db, userId, draft.securityId, today);
    return null;
  } catch (error) {
    if (error instanceof QualityScoreError || (error instanceof Error && (error.name === "ScoringError" || error.name === "ScoreRunError"))) return error.message;
    throw error;
  }
}
