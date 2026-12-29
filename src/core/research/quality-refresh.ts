import type { PortfolioDatabase } from "@/core/portfolio";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { scoreRunsRepository, type ScoreRun } from "@/core/db/repositories/score-runs";
import { computeScore, restoreInput, type PlainDate, type ScoreInputs, type ScoreResult, type ScoreTemplate, type SubFactorInput } from "@/core/finance";
import { REFRESH_MIN_MOVE, SCORE_REFRESH_TRIGGER } from "./score-refresh-rules";
import { scoreTemplate } from "./score-templates";
import { statementMetricInputs, STORED_STATEMENTS_SOURCE } from "./statement-metrics";

/**
 * Keeps quality scores up to date with the accounts Orion stores (D-086). A
 * saved score holds the figures its accounts gave that day; when a new year or
 * a line it lacked arrives, this works it out again with ollie's own judgements
 * and their dates, so nobody has to save it a second time.
 */

/** The stored run's inputs with every figure from the accounts read again; the accounts win over a figure given while they lacked it. */
export function refreshedQualityInputs(template: ScoreTemplate, run: Pick<ScoreRun, "inputs">, measured: ScoreInputs): Record<string, SubFactorInput> {
  const keys = new Set(template.pillars.flatMap((p) => p.subFactors.map((f) => f.key)));
  const out: Record<string, SubFactorInput> = {};
  for (const [key, stored] of Object.entries(run.inputs)) {
    if (keys.has(key) && !(stored.kind === "metric" && stored.source === STORED_STATEMENTS_SOURCE)) out[key] = restoreInput(stored);
  }
  for (const [key, input] of Object.entries(measured)) if (input && keys.has(key)) out[key] = input;
  return out;
}

/** Whether the new score says something the stored one does not: another grade, more or less of it backed by evidence, or a total that moved by a point or more. */
export function qualityMoved(run: Pick<ScoreRun, "grade" | "coverage" | "rawTotal">, result: ScoreResult): boolean {
  return run.grade !== result.grade || !result.coverage.equals(run.coverage) || result.rawTotal.minus(run.rawTotal).abs().greaterThanOrEqualTo(REFRESH_MIN_MOVE);
}

/** Works one company's quality score out again as of `today`; returns the new run, or null when there is none to refresh or nothing moved. */
export async function refreshQualityScore(db: PortfolioDatabase, userId: string, securityId: string, today: PlainDate): Promise<ScoreRun | null> {
  const runs = scoreRunsRepository(db, userId);
  const [latest] = await runs.history(securityId, "quality", 1);
  const template = latest && scoreTemplate("quality", latest.templateId);
  if (!latest || !template || latest.templateVersion !== template.version || latest.asOf.slice(0, 10) > today) return null;
  const statements = await financialStatementsRepository(db).listForSecurity(securityId, { periodLength: "annual" });
  const inputs = refreshedQualityInputs(template, latest, statementMetricInputs(statements, today).inputs);
  const result = computeScore(template, inputs, today);
  return qualityMoved(latest, result) ? runs.record({ securityId, result, inputs, trigger: SCORE_REFRESH_TRIGGER }) : null;
}
