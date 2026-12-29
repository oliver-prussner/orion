import type { PortfolioDatabase } from "@/core/portfolio";
import { scoreRunsRepository, type ScoreRun } from "@/core/db/repositories/score-runs";
import { computeScore, OPPORTUNITY_CURRENT, plainDate, restoreInput, toDecimal, type OpportunityVerdict, type PlainDate, type ScoreInputs, type ScoreResult, type SubFactorInput } from "@/core/finance";
import { loadOpportunityFacts, verdictFor } from "./opportunity-facts";
import { OPPORTUNITY_MEASURED_KEYS } from "./opportunity-inputs";

/**
 * Keeps opportunity scores up to date (D-073). A score saved by ollie measures
 * the price, valuation and quality score as they were that day; this scores the
 * company again with today's, keeping ollie's own judgements and their dates.
 */

/** Who made a run that the refresh added. */
export const SCORE_REFRESH_TRIGGER = "job:score-refresh";

/** A move in the total smaller than this is noise and adds no run. */
export const REFRESH_MIN_MOVE = toDecimal(1);

/** What the current template asks for; a run made with an older version can hold figures it no longer uses. */
const CURRENT_KEYS: ReadonlySet<string> = new Set(OPPORTUNITY_CURRENT.pillars.flatMap((p) => p.subFactors.map((f) => f.key)));

/** The judgements and hand-entered figures of a stored run that the current template uses, without anything Orion measures itself. */
export function judgedInputs(run: Pick<ScoreRun, "inputs">): Record<string, SubFactorInput> {
  const out: Record<string, SubFactorInput> = {};
  for (const [key, stored] of Object.entries(run.inputs)) if (CURRENT_KEYS.has(key) && !OPPORTUNITY_MEASURED_KEYS.has(key)) out[key] = restoreInput(stored);
  return out;
}

/** The day a person last judged this score: a refresh keeps the judgements' dates. A run with no judgements counts from its own date. */
export function judgedOn(run: Pick<ScoreRun, "inputs" | "asOf">): PlainDate {
  const dates = Object.values(run.inputs)
    .filter((i) => i.kind === "rubric")
    .map((i) => i.asOf.slice(0, 10));
  return plainDate(dates.length > 0 ? dates.reduce((a, b) => (a > b ? a : b)) : run.asOf.slice(0, 10));
}

/** Whether a new score says something the stored one does not: another action, grade, cap or reason, or a total that moved by a point or more. */
export function scoreMoved(run: Pick<ScoreRun, "grade" | "rawTotal" | "verdict">, result: ScoreResult, verdict: OpportunityVerdict): boolean {
  if (!run.verdict || run.grade !== result.grade) return true;
  if (run.verdict.action !== verdict.action || run.verdict.capped !== verdict.capped || run.verdict.reasons.join("\n") !== verdict.reasons.join("\n")) return true;
  return result.rawTotal.minus(run.rawTotal).abs().greaterThanOrEqualTo(REFRESH_MIN_MOVE);
}

/** Scores one company's opportunity again as of `today`; returns the new run, or null when there is no score to refresh or nothing moved. */
export async function refreshOpportunityScore(db: PortfolioDatabase, userId: string, securityId: string, today: PlainDate): Promise<ScoreRun | null> {
  const runs = scoreRunsRepository(db, userId);
  const [latest] = await runs.history(securityId, "opportunity", 1);
  if (!latest || latest.templateId !== OPPORTUNITY_CURRENT.id || latest.asOf.slice(0, 10) > today) return null;
  const { facts, gates } = await loadOpportunityFacts(db, userId, securityId, today);
  const inputs: ScoreInputs = { ...judgedInputs(latest), ...facts.inputs };
  const result = computeScore(OPPORTUNITY_CURRENT, inputs, today);
  const verdict = verdictFor(result, inputs, facts, gates);
  // The questions ollie answers are the same in every version, so a score made with an older one is moved to the current one (D-079).
  if (latest.templateVersion === OPPORTUNITY_CURRENT.version && !scoreMoved(latest, result, verdict)) return null;
  return runs.record({ securityId, result, inputs, verdict, trigger: SCORE_REFRESH_TRIGGER });
}

/** Refreshes every company the user has an opportunity score for; returns how many got a new run. */
export async function refreshOpportunityScores(db: PortfolioDatabase, userId: string, today: PlainDate): Promise<{ checked: number; updated: number }> {
  const scored = [...(await scoreRunsRepository(db, userId).latestAll())].filter(([, s]) => s.opportunity).map(([id]) => id);
  let updated = 0;
  for (const id of scored) if (await refreshOpportunityScore(db, userId, id, today)) updated += 1;
  return { checked: scored.length, updated };
}
