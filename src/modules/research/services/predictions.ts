import { fullDate } from "@/lib/ui/dates";
import type { Db } from "@/core/db/client";
import { predictionsRepository, type StoredPrediction } from "@/core/db/repositories/predictions";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { toDecimal, type Decimal } from "@/core/finance";
import { buildScorecard, type ExpectedReturnPrediction, type FundamentalsPrediction, type ScenarioPrediction, type Scorecard, type ScorecardRow } from "@/core/predictions";
import { correctedPredictions } from "@/core/predictions/load-track-record";

/** What a scenario prediction is scored on: reported results under method 2, else the price. */
export function predictionBasis(p: Pick<StoredPrediction, "kind" | "resolutionRule">): "fundamentals" | "price" | null {
  if (p.kind === "expected_return") return null;
  return p.resolutionRule.rule === "scenario_fundamentals" ? "fundamentals" : "price";
}

const passScores = (p: StoredPrediction) => {
  const outcome = p.resolution?.outcome as { passBrierScores?: readonly string[] } | undefined;
  return outcome?.passBrierScores?.map((s) => toDecimal(s));
};

/** Scorecard rows for the ledger: scenario events say which scenario came closest. */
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
  if (o.basis === "fundamentals") return `Reported ${o.fiscalPeriod} results landed closest to the ${o.nearestScenario} case. Score ${r.brierScore!.toFixed(3)}`;
  const returned = `${percent(o.realisedYearlyReturn)} a year (${o.close} on ${fullDate(o.closeDate)})`;
  if (p.kind !== "expected_return") return `The price landed closest to the ${o.nearestScenario} case: ${returned}. Score ${r.brierScore!.toFixed(3)}`;
  return `It returned ${returned}, ${toDecimal(r.error!).isNegative() ? `${percent(toDecimal(r.error!).abs())} a year less` : `${percent(r.error!)} a year more`} than predicted`;
}

const odds = (p: string) => `${toDecimal(p).times(100).toDecimalPlaces(1).toString()}%`;

/** What a prediction says, short enough to scan. The full sentence stays in the ledger as recorded. */
export function predictionSays(p: Pick<StoredPrediction, "kind" | "horizonYears" | "prediction">): string {
  if (p.kind === "expected_return") return `${percent((p.prediction as ExpectedReturnPrediction).annualReturn)} a year over ${p.horizonYears} ${p.horizonYears === 1 ? "year" : "years"}`;
  const text = (p.prediction as ScenarioPrediction | FundamentalsPrediction).scenarios.map((s) => `${s.name} ${odds(s.probability)}`).join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** How a prediction is measured, for the ledger table. */
export function predictionMeasure(p: Pick<StoredPrediction, "kind" | "resolutionRule">): string {
  const method = p.resolutionRule.method ?? 1;
  if (p.kind === "expected_return") return method === 1 ? "Return if the price reaches the value (older method)" : "Return if the price reaches the value";
  if (predictionBasis(p) === "fundamentals") return "Which case reported results land closest to";
  return p.kind === "price_convergence" ? "Which case the share price lands closest to" : "Which case the share price lands closest to (older method)";
}
