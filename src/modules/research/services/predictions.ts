import { fullDate } from "@/lib/ui/dates";
import type { Db } from "@/core/db/client";
import { predictionsRepository, type StoredPrediction } from "@/core/db/repositories/predictions";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { toDecimal, type Decimal } from "@/core/finance";
import { buildScorecard, type FundamentalsPrediction, type ScenarioPrediction, type Scorecard, type ScorecardRow } from "@/core/predictions";
import { correctedPredictions } from "@/core/predictions/load-track-record";

/** Scorecard rows for the ledger: scenario events say which scenario came closest. */
/** What a scenario prediction is scored on: reported results under method 2, else the price. */
export function predictionBasis(p: Pick<StoredPrediction, "kind" | "resolutionRule">): "fundamentals" | "price" | null {
  if (p.kind === "expected_return") return null;
  return p.resolutionRule.rule === "scenario_fundamentals" ? "fundamentals" : "price";
}

const passScores = (p: StoredPrediction) => {
  const outcome = p.resolution?.outcome as { passBrierScores?: readonly string[] } | undefined;
  return outcome?.passBrierScores?.map((s) => toDecimal(s));
};

export function scorecardRows(predictions: readonly StoredPrediction[], sectors: ReadonlyMap<string, string>): ScorecardRow[] {
  return predictions.map((p) => {
    const nearest = p.resolution?.outcome.nearestScenario;
    const basis = predictionBasis(p);
    const events =
      basis !== null && nearest
        ? (p.prediction as ScenarioPrediction | FundamentalsPrediction).scenarios.map((s) => ({ probability: s.probability, happened: s.name === nearest }))
        : [];
    return {
      kind: p.kind,
      horizonYears: p.horizonYears,
      riskTier: p.riskTier,
      sector: sectors.get(p.securityId) ?? null,
      brierScore: p.resolution?.brierScore ?? null,
      error: p.resolution?.error ?? null,
      resolved: p.resolution !== null,
      basis,
      events,
      passBrierScores: passScores(p),
    };
  });
}

export async function loadScorecard(db: Db, userId: string): Promise<{ predictions: StoredPrediction[]; corrected: Map<string, number>; scorecard: Scorecard }> {
  const predictions = await predictionsRepository(db, userId).list();
  const sectors = await sectorsRepository(db, userId).forSecurities([...new Set(predictions.map((p) => p.securityId))]);
  const corrected = correctedPredictions(predictions);
  const counted = predictions.filter((p) => !corrected.has(p.valuationVersionId));
  return { predictions, corrected, scorecard: buildScorecard(scorecardRows(counted, sectors)) };
}

/** "12.3%" with one decimal place. */
export const percent = (fraction: Decimal | string) => `${toDecimal(fraction).times(100).toFixed(1)}%`;

/** The result of a prediction in words. */
export function predictionResult(p: StoredPrediction): string {
  const r = p.resolution;
  if (!r) {
    if (p.resolutionRule.rule === "scenario_fundamentals") return `Open: checked from ${fullDate(p.resolvesOn)} once ${(p.prediction as FundamentalsPrediction).target.fiscalPeriod} results are recorded`;
    return `Open until ${fullDate(p.resolvesOn)}`;
  }
  const o = r.outcome;
  if (o.basis === "fundamentals") return `Reported ${o.fiscalPeriod} results nearest ${o.nearestScenario}; Brier ${r.brierScore!.toFixed(3)}`;
  const realised = `realised ${percent(o.realisedYearlyReturn)} a year (close ${o.close} on ${fullDate(o.closeDate)})`;
  if (p.kind !== "expected_return") return `Price nearest ${o.nearestScenario}; ${realised}; Brier ${r.brierScore!.toFixed(3)}`;
  return `${realised}; off by ${percent(r.error!)}`;
}

/** How a prediction is measured, for the ledger table. */
export function predictionMeasure(p: Pick<StoredPrediction, "kind" | "resolutionRule">): string {
  const method = p.resolutionRule.method ?? 1;
  if (p.kind === "expected_return") return method === 1 ? "Expected return (method 1: bear value grown too)" : "Return if the price reaches value";
  if (predictionBasis(p) === "fundamentals") return "Scenario odds on reported results";
  return p.kind === "price_convergence" ? "Scenario odds on price (market, not forecast)" : "Scenario odds on price (method 1)";
}
