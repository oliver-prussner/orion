import { computeRatios, evaluateMetric, mergeStatements, toDecimal, type Decimal, type IndicatorStatus, type StatementInput } from "@/core/finance";
import type { ThesisPillar } from "./structure";

/** The latest value of each metric for one security, with what it describes. */
export type MetricSource = "statements" | "prices" | "events" | "ledger";
export type MetricValues = ReadonlyMap<string, { value: Decimal | null; period: string; source: MetricSource }>;

/**
 * Latest annual ratios from stored statements (the newest fiscal year's value,
 * null where that year cannot give one) plus the latest close as "price".
 */
export function latestMetricValues(
  statements: readonly StatementInput[],
  close: { value: Decimal; date: string } | null,
  shortInterest: { percent: Decimal; date: string } | null = null,
  hitRate: { percent: Decimal; asOf: string } | null = null,
): MetricValues {
  const out = new Map<string, { value: Decimal | null; period: string; source: MetricSource }>();
  const periods = mergeStatements(statements.filter((s) => s.periodLength === "annual"));
  const latest = periods.at(-1);
  if (latest) {
    for (const r of computeRatios(periods)) {
      if (r.fiscalPeriodEnd === latest.periodEnd && r.periodLength === "annual") out.set(r.metric, { value: r.value, period: r.fiscalPeriod, source: "statements" });
    }
  }
  if (close) out.set("price", { value: close.value, period: close.date, source: "prices" });
  if (shortInterest) out.set("short_interest", { value: shortInterest.percent, period: shortInterest.date, source: "events" });
  if (hitRate) out.set("management_hit_rate", { value: hitRate.percent, period: hitRate.asOf, source: "ledger" });
  return out;
}

export interface IndicatorResult {
  readonly indicatorKey: string;
  readonly status: IndicatorStatus;
  readonly value: string | null;
  readonly period: string | null;
  readonly source: MetricSource;
}

/** Evaluates every metric indicator of a thesis; manual indicators are left to ollie. */
export function evaluatePillars(pillars: readonly ThesisPillar[], values: MetricValues): IndicatorResult[] {
  const results: IndicatorResult[] = [];
  for (const pillar of pillars) {
    for (const ind of pillar.indicators) {
      if (ind.kind !== "metric") continue;
      const v = values.get(ind.metric);
      results.push({
        indicatorKey: ind.key,
        status: evaluateMetric(v?.value ?? null, ind.comparator, toDecimal(ind.threshold)),
        value: v?.value?.toString() ?? null,
        period: v?.period ?? null,
        source: v?.source ?? (ind.metric === "price" ? "prices" : ind.metric === "short_interest" ? "events" : ind.metric === "management_hit_rate" ? "ledger" : "statements"),
      });
    }
  }
  return results;
}

/** True when a result says something new (prices: only a new status) compared with the indicator's latest stored check. */
export function changed(result: IndicatorResult, previous: { status: string; value: string | null; period: string | null } | undefined): boolean {
  if (!previous) return true;
  if (previous.status !== result.status) return true;
  // A price moves every day: only a change of status is news.
  if (result.source === "prices") return false;
  if (previous.period !== result.period) return true;
  if (previous.value === null || result.value === null) return previous.value !== result.value;
  return !toDecimal(previous.value).equals(result.value);
}
