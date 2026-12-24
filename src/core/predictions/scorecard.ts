import { calibrationBuckets, meanScore, summariseErrors, type CalibrationBucket, type Decimal, type ErrorSummary, type ProbabilityEvent } from "@/core/finance";
import type { PredictionKind } from "./from-valuation";

/** One ledger row, as the scorecard needs it. */
export interface ScorecardRow {
  readonly kind: PredictionKind;
  readonly horizonYears: number;
  readonly riskTier: string | null;
  readonly sector: string | null;
  readonly brierScore: Decimal | null;
  readonly error: Decimal | null;
  readonly resolved: boolean;
  /** What a scenario prediction is scored on: reported results (method 2) or the price (method 1 and price convergence); null for expected returns. */
  readonly basis: "fundamentals" | "price" | null;
  /** Scenario predictions once resolved: each scenario's probability and whether it was the closest. */
  readonly events: readonly ProbabilityEvent[];
  /** Brier scores of the three independent passes, when the odds were their median (issue #242). */
  readonly passBrierScores?: readonly Decimal[];
}

export interface GroupScore {
  readonly group: string;
  readonly count: number;
  readonly meanBrier: Decimal | null;
}

export interface Scorecard {
  readonly total: number;
  readonly resolved: number;
  readonly pending: number;
  /** Scenario probabilities scored on reported results: the forecast-accuracy record (D-034). */
  readonly probabilities: { readonly count: number; readonly meanBrier: Decimal | null };
  /** Scenario probabilities scored on where the price went: a measure of the market, kept apart. */
  readonly priceConvergence: { readonly count: number; readonly meanBrier: Decimal | null };
  /**
   * Predictions whose odds were the median of three passes (issue #242): the
   * median's average Brier score beside the average of the single passes, so
   * it shows whether taking the median helped.
   */
  readonly medianOfPasses: { readonly count: number; readonly meanMedianBrier: Decimal | null; readonly meanPassBrier: Decimal | null };
  readonly byRiskTier: readonly GroupScore[];
  readonly bySector: readonly GroupScore[];
  readonly calibration: readonly CalibrationBucket[];
  readonly returnsByHorizon: readonly (ErrorSummary & { readonly horizonYears: number })[];
}

function groupScores(rows: readonly ScorecardRow[], key: (r: ScorecardRow) => string): GroupScore[] {
  const groups = new Map<string, Decimal[]>();
  for (const r of rows) {
    if (!r.brierScore) continue;
    const k = key(r);
    groups.set(k, [...(groups.get(k) ?? []), r.brierScore]);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([group, scores]) => ({ group, count: scores.length, meanBrier: meanScore(scores) }));
}

/**
 * Sums up the ledger (issue #196): Brier scores overall, by risk tier and
 * sector, and calibration, from scenario probabilities scored on reported
 * results only; price convergence separately; expected-return errors.
 */
export function buildScorecard(rows: readonly ScorecardRow[]): Scorecard {
  const scored = rows.filter((r) => r.resolved && r.basis === "fundamentals" && r.brierScore);
  const onPrice = rows.filter((r) => r.resolved && r.basis === "price" && r.brierScore);
  const horizons = [...new Set(rows.filter((r) => r.kind === "expected_return").map((r) => r.horizonYears))].sort((a, b) => a - b);
  return {
    total: rows.length,
    resolved: rows.filter((r) => r.resolved).length,
    pending: rows.filter((r) => !r.resolved).length,
    probabilities: { count: scored.length, meanBrier: meanScore(scored.map((r) => r.brierScore!)) },
    priceConvergence: { count: onPrice.length, meanBrier: meanScore(onPrice.map((r) => r.brierScore!)) },
    medianOfPasses: (() => {
      const withPasses = scored.filter((r) => r.passBrierScores && r.passBrierScores.length > 0);
      return { count: withPasses.length, meanMedianBrier: meanScore(withPasses.map((r) => r.brierScore!)), meanPassBrier: meanScore(withPasses.flatMap((r) => r.passBrierScores!)) };
    })(),
    byRiskTier: groupScores(scored, (r) => r.riskTier ?? "none"),
    bySector: groupScores(scored, (r) => r.sector ?? "none"),
    calibration: calibrationBuckets(scored.flatMap((r) => r.events)),
    returnsByHorizon: horizons.map((h) => ({
      horizonYears: h,
      ...summariseErrors(rows.filter((r) => r.kind === "expected_return" && r.horizonYears === h && r.resolved && r.error).map((r) => r.error!)),
    })),
  };
}
