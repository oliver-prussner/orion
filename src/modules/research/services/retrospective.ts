import type { Db } from "@/core/db/client";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { outcomesRepository, type Outcome } from "@/core/db/repositories/outcomes";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { retrospectivesRepository, type Retrospective, type VersionForecasts } from "@/core/db/repositories/retrospectives";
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
import { correctedVersions } from "@/core/predictions";

export interface VersionReview {
  readonly versionId: string;
  readonly versionNumber: number;
  /** The version that corrected this one within days (D-062); such a version is shown but not counted. */
  readonly correctedBy: number | null;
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

/** One company's forecasts, version by version, against what it reported. */
function reviewVersions(securityId: string, forecasts: readonly VersionForecasts[], outcomes: readonly Outcome[]): VersionReview[] {
  const corrected = correctedVersions(forecasts.map((v) => ({ ...v, securityId })));
  return forecasts.map((v) => {
    const comparisons = compareForecasts(v.forecasts, outcomes, v.currency);
    return { versionId: v.versionId, versionNumber: v.versionNumber, correctedBy: corrected.get(v.versionId) ?? null, asOf: v.asOf, currency: v.currency, comparisons, summary: summariseAccuracy(comparisons) };
  });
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
  const versions = reviewVersions(securityId, forecasts, outcomes);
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
  if (s.meanAbsolutePercentError) parts.push(`the most likely value missed by ${s.meanAbsolutePercentError.times(100).toFixed(1)}% on average`);
  if (s.bias && !s.bias.isZero()) parts.push(`forecasts were ${s.bias.abs().times(100).toFixed(1)}% too ${s.bias.gt(0) ? "low" : "high"} on average`);
  return `${parts.join(", ")}.`;
}

export interface ForecastAccuracyRow {
  readonly securityId: string;
  readonly security: string;
  readonly summary: ForecastAccuracySummary;
}

/**
 * Forecast figures of every valuation version not corrected within days (D-062) against reported results, for
 * the scorecard (issue #196): one summary per security and one over all.
 * Reads the existing forecasts and outcomes stores; nothing is copied.
 */
export async function loadForecastAccuracy(db: Db, userId: string): Promise<{ rows: ForecastAccuracyRow[]; overall: ForecastAccuracySummary }> {
  const [latest, forecasts, outcomes] = await Promise.all([
    valuationsRepository(db, userId).listLatest(),
    retrospectivesRepository(db, userId).forecastsBySecurity(),
    outcomesRepository(db, userId).listCurrent(),
  ]);
  const all: ForecastComparison[] = [];
  const rows: ForecastAccuracyRow[] = [];
  for (const v of latest) {
    const versions = reviewVersions(v.securityId, forecasts.get(v.securityId) ?? [], outcomes.filter((o) => o.securityId === v.securityId));
    const comparisons = versions.filter((x) => x.correctedBy === null).flatMap((x) => x.comparisons);
    all.push(...comparisons);
    rows.push({ securityId: v.securityId, security: `${v.exchangeCode}:${v.ticker}`, summary: summariseAccuracy(comparisons) });
  }
  return { rows: rows.filter((r) => r.summary.compared > 0), overall: summariseAccuracy(all) };
}
