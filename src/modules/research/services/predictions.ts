import type { Db } from "@/core/db/client";
import { predictionsRepository, type StoredPrediction } from "@/core/db/repositories/predictions";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { toDecimal, type Decimal } from "@/core/finance";
import { buildScorecard, type ScenarioPrediction, type Scorecard, type ScorecardRow } from "@/core/predictions";

/** Scorecard rows for the ledger: scenario events say which scenario came closest. */
export function scorecardRows(predictions: readonly StoredPrediction[], sectors: ReadonlyMap<string, string>): ScorecardRow[] {
  return predictions.map((p) => {
    const nearest = p.resolution?.outcome.nearestScenario;
    const events =
      p.kind === "scenario_probabilities" && nearest
        ? (p.prediction as ScenarioPrediction).scenarios.map((s) => ({ probability: s.probability, happened: s.name === nearest }))
        : [];
    return {
      kind: p.kind,
      horizonYears: p.horizonYears,
      riskTier: p.riskTier,
      sector: sectors.get(p.securityId) ?? null,
      brierScore: p.resolution?.brierScore ?? null,
      error: p.resolution?.error ?? null,
      resolved: p.resolution !== null,
      events,
    };
  });
}

export async function loadScorecard(db: Db, userId: string): Promise<{ predictions: StoredPrediction[]; scorecard: Scorecard }> {
  const predictions = await predictionsRepository(db, userId).list();
  const sectors = await sectorsRepository(db, userId).forSecurities([...new Set(predictions.map((p) => p.securityId))]);
  return { predictions, scorecard: buildScorecard(scorecardRows(predictions, sectors)) };
}

/** "12.3%" with one decimal place. */
export const percent = (fraction: Decimal | string) => `${toDecimal(fraction).times(100).toFixed(1)}%`;

/** The result of a prediction in words. */
export function predictionResult(p: StoredPrediction): string {
  const r = p.resolution;
  if (!r) return `Open until ${p.resolvesOn}`;
  const realised = `realised ${percent(r.outcome.realisedYearlyReturn)} a year (close ${r.outcome.close} on ${r.outcome.closeDate})`;
  if (p.kind === "scenario_probabilities") return `Closest: ${r.outcome.nearestScenario}; ${realised}; Brier ${r.brierScore!.toFixed(3)}`;
  return `${realised}; off by ${percent(r.error!)}`;
}
