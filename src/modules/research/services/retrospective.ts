import type { Db } from "@/core/db/client";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { outcomesRepository, type Outcome } from "@/core/db/repositories/outcomes";
import { retrospectivesRepository, type Retrospective } from "@/core/db/repositories/retrospectives";
import {
  compareForecasts,
  OUTCOME_METRIC_DEFINITIONS,
  summariseAccuracy,
  type CurrencyCode,
  type Decimal,
  type ForecastAccuracySummary,
  type ForecastComparison,
  type OutcomeMetric,
  type PlainDate,
} from "@/core/finance";

export interface VersionReview {
  readonly versionId: string;
  readonly versionNumber: number;
  readonly asOf: PlainDate;
  readonly currency: CurrencyCode;
  readonly comparisons: readonly ForecastComparison[];
  readonly summary: ForecastAccuracySummary;
}

export interface RetrospectiveView {
  readonly versions: readonly VersionReview[];
  readonly outcomes: readonly Outcome[];
  readonly retrospectives: readonly Retrospective[];
  /** Providers with stored annual statements for the security. */
  readonly statementProviders: readonly string[];
}

/** Forecasts of every valuation version against the recorded outcomes, plus the lessons log (issue #98). */
export async function loadRetrospective(db: Db, userId: string, securityId: string): Promise<RetrospectiveView> {
  const retro = retrospectivesRepository(db, userId);
  const [forecasts, outcomes, retrospectives, statements] = await Promise.all([
    retro.forecastsForSecurity(securityId),
    outcomesRepository(db, userId).current(securityId),
    retro.listForSecurity(securityId),
    financialStatementsRepository(db).listForSecurity(securityId, { periodLength: "annual" }),
  ]);
  const versions = forecasts.map((v) => {
    const comparisons = compareForecasts(v.forecasts, outcomes, v.currency);
    return { versionId: v.versionId, versionNumber: v.versionNumber, asOf: v.asOf, currency: v.currency, comparisons, summary: summariseAccuracy(comparisons) };
  });
  return { versions, outcomes, retrospectives, statementProviders: [...new Set(statements.map((s) => s.provider))].sort() };
}

export const metricLabel = (metric: string) => OUTCOME_METRIC_DEFINITIONS[metric as OutcomeMetric]?.label ?? metric;

/** "104.5m" for whole units, one decimal place in millions. */
export function millions(value: Decimal): string {
  return `${value.dividedBy(1_000_000).toFixed(1)}m`;
}

/** "+5.3%" with a sign, one decimal place. */
export function signedPercent(fraction: Decimal): string {
  const pct = fraction.times(100).toFixed(1);
  return fraction.gt(0) ? `+${pct}%` : `${pct}%`;
}

/** Plain-language summary of a version's accuracy, or null with nothing compared. */
export function describeAccuracy(s: ForecastAccuracySummary): string | null {
  if (s.compared === 0) return null;
  const parts = [`${s.compared} of ${s.compared + s.notComparable} forecasts compared`, `${s.hitRate!.times(100).toFixed(0)}% within the bear-to-bull range`];
  if (s.meanAbsolutePercentError) parts.push(`base case missed by ${s.meanAbsolutePercentError.times(100).toFixed(1)}% on average`);
  if (s.bias && !s.bias.isZero()) parts.push(`forecasts were ${s.bias.abs().times(100).toFixed(1)}% too ${s.bias.gt(0) ? "low" : "high"} on average`);
  return `${parts.join(", ")}.`;
}
