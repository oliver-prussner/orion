import type { CurrencyCode } from "./currency";
import { Decimal } from "./decimal";
import { normalisePeriod } from "./periods";

/**
 * Forecast versus outcome (roadmap C5, issue #98). Compares what a valuation
 * forecast with what the company later reported, per year and metric, and sums
 * up how good the forecasts were. Pure and decimal only; nothing is estimated:
 * a pair without a reported figure, or in another currency, is reported as not
 * comparable with the reason.
 */

export type ForecastScenario = "bear" | "base" | "bull";

export interface ForecastPoint {
  readonly fiscalPeriod: string;
  readonly metric: string;
  readonly scenario: ForecastScenario;
  /** Whole currency units. */
  readonly value: Decimal;
}

export interface OutcomePoint {
  readonly fiscalPeriod: string;
  readonly metric: string;
  /** Whole currency units. */
  readonly value: Decimal;
  readonly currency: CurrencyCode;
}

export interface ForecastComparison {
  readonly fiscalPeriod: string;
  readonly metric: string;
  readonly base: Decimal | null;
  readonly low: Decimal | null;
  readonly high: Decimal | null;
  readonly actual: Decimal | null;
  /** actual - base forecast. Positive: the company did better than forecast. */
  readonly error: Decimal | null;
  /** error / |actual|. Null when the actual is zero. */
  readonly percentError: Decimal | null;
  /** True when the actual fell within the bear-to-bull range. */
  readonly withinRange: boolean | null;
  /** Why the pair cannot be compared, or null. */
  readonly reason: string | null;
}

export interface ForecastAccuracySummary {
  /** Pairs with both a forecast and a reported figure. */
  readonly compared: number;
  readonly notComparable: number;
  /** Share of compared pairs whose actual fell in the bear-to-bull range (0 to 1). */
  readonly hitRate: Decimal | null;
  /** Mean of |percentError| for the base case. */
  readonly meanAbsolutePercentError: Decimal | null;
  /** Mean of percentError. Positive: forecasts were too low on average; negative: too high. */
  readonly bias: Decimal | null;
}

export class ForecastAccuracyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ForecastAccuracyError";
  }
}

const ZERO = new Decimal(0);
const key = (fiscalPeriod: string, metric: string) => `${normalisePeriod(fiscalPeriod)}\u0000${metric}`;

/**
 * Pairs each forecast year and metric with the reported outcome, in forecast
 * order. `currency` is the forecast's currency; an outcome in another currency
 * is not converted.
 */
export function compareForecasts(forecasts: readonly ForecastPoint[], outcomes: readonly OutcomePoint[], currency: CurrencyCode): ForecastComparison[] {
  const actuals = new Map<string, OutcomePoint>();
  for (const o of outcomes) {
    const k = key(o.fiscalPeriod, o.metric);
    if (actuals.has(k)) throw new ForecastAccuracyError(`Two reported figures for ${o.fiscalPeriod} ${o.metric}.`);
    actuals.set(k, o);
  }
  const groups = new Map<string, { fiscalPeriod: string; metric: string; values: Partial<Record<ForecastScenario, Decimal>> }>();
  for (const f of forecasts) {
    const k = key(f.fiscalPeriod, f.metric);
    const g = groups.get(k) ?? { fiscalPeriod: f.fiscalPeriod, metric: f.metric, values: {} };
    if (g.values[f.scenario]) throw new ForecastAccuracyError(`Two ${f.scenario} forecasts for ${f.fiscalPeriod} ${f.metric}.`);
    g.values[f.scenario] = f.value;
    groups.set(k, g);
  }

  return [...groups.entries()].map(([k, g]) => {
    const base = g.values.base ?? null;
    const scenarioValues = Object.values(g.values);
    const low = scenarioValues.length ? Decimal.min(...scenarioValues) : null;
    const high = scenarioValues.length ? Decimal.max(...scenarioValues) : null;
    const empty = { fiscalPeriod: g.fiscalPeriod, metric: g.metric, base, low, high, actual: null, error: null, percentError: null, withinRange: null };
    const outcome = actuals.get(k);
    if (!outcome) return { ...empty, reason: "Not reported yet." };
    if (outcome.currency !== currency) return { ...empty, actual: outcome.value, reason: `Reported in ${outcome.currency}, forecast in ${currency}.` };
    if (!base) return { ...empty, actual: outcome.value, reason: "No base-case forecast." };
    const actual = outcome.value;
    const error = actual.minus(base);
    return {
      ...empty,
      actual,
      error,
      percentError: actual.isZero() ? null : error.dividedBy(actual.abs()),
      withinRange: actual.gte(low!) && actual.lte(high!),
      reason: null,
    };
  });
}

/** Hit rate, mean absolute percentage error and bias over compared pairs. */
export function summariseAccuracy(comparisons: readonly ForecastComparison[]): ForecastAccuracySummary {
  const compared = comparisons.filter((c) => c.reason === null);
  const pct = compared.map((c) => c.percentError).filter((p): p is Decimal => p !== null);
  const mean = (xs: readonly Decimal[]) => (xs.length ? xs.reduce((a, b) => a.plus(b), ZERO).dividedBy(xs.length) : null);
  return {
    compared: compared.length,
    notComparable: comparisons.length - compared.length,
    hitRate: compared.length ? new Decimal(compared.filter((c) => c.withinRange).length).dividedBy(compared.length) : null,
    meanAbsolutePercentError: mean(pct.map((p) => p.abs())),
    bias: mean(pct),
  };
}
