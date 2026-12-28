import type { PortfolioDatabase } from "@/core/portfolio";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { scoreDraftsRepository, type ScoreDraft } from "@/core/db/repositories/score-drafts";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import type { PlainDate } from "@/core/finance";
import { buildOpportunityScore, loadOpportunityFacts } from "./opportunity-score";
import { buildQualityScore, QUALITY_TEMPLATES, QualityScoreError, type Judgement, type ManualMetric } from "./quality-score";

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
      const { result, inputs } = buildQualityScore({ template, statements, judgements, metrics, today });
      runId = (await runs.record({ securityId: draft.securityId, result, inputs, trigger: "user" })).id;
    } else {
      const { facts, gates } = await loadOpportunityFacts(db, userId, draft.securityId, today);
      const { result, inputs, verdict } = buildOpportunityScore({ facts, judgements, metrics, gates, today });
      runId = (await runs.record({ securityId: draft.securityId, result, inputs, verdict, trigger: "user" })).id;
    }
    await scoreDraftsRepository(db, userId).markUsed(draft.id, runId);
    return null;
  } catch (error) {
    if (error instanceof QualityScoreError || (error instanceof Error && (error.name === "ScoringError" || error.name === "ScoreRunError"))) return error.message;
    throw error;
  }
}
