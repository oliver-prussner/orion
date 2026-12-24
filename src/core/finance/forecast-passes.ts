import { PredictionScoringError } from "./calibration";
import { toDecimal, type Decimal, type DecimalInput } from "./decimal";

/**
 * Median of independent forecasts (issue #242, idea from Metaculus
 * forecasting-tools, method only). Bear, base and bull probabilities are
 * asked for in three separate passes; the probability used is the median of
 * the passes for each scenario, rescaled so the three add up to 100%, and the
 * spread (highest minus lowest pass) shows how unsure the forecaster was.
 */

export const FORECAST_PASSES = 3;
export const PASS_SCENARIOS = ["bear", "base", "bull"] as const;
export type PassScenario = (typeof PASS_SCENARIOS)[number];
export type ScenarioProbabilities = Readonly<Record<PassScenario, DecimalInput>>;

export interface MedianOfPasses {
  /** Median per scenario, rescaled to add up to exactly 1, to 4 decimal places (rounding left on base). */
  readonly weights: Readonly<Record<PassScenario, Decimal>>;
  /** Highest minus lowest pass, per scenario. */
  readonly spread: Readonly<Record<PassScenario, Decimal>>;
  /** The largest of the three spreads. */
  readonly maxSpread: Decimal;
}

const median3 = (values: readonly Decimal[]): Decimal => [...values].sort((a, b) => a.comparedTo(b))[1]!;

export function medianOfPasses(passes: readonly ScenarioProbabilities[]): MedianOfPasses {
  if (passes.length !== FORECAST_PASSES) throw new PredictionScoringError(`Give exactly ${FORECAST_PASSES} independent passes.`);
  const values = passes.map((p, i) => {
    const ps = PASS_SCENARIOS.map((s) => toDecimal(p[s]));
    if (ps.some((x) => x.isNegative() || x.greaterThan(1))) throw new PredictionScoringError(`Pass ${i + 1}: probabilities must be between 0% and 100%.`);
    if (!ps.reduce((a, b) => a.plus(b), toDecimal(0)).equals(1)) throw new PredictionScoringError(`Pass ${i + 1}: probabilities must add up to 100%.`);
    return ps;
  });
  const medians = PASS_SCENARIOS.map((_, j) => median3(values.map((v) => v[j]!)));
  const total = medians.reduce((a, b) => a.plus(b), toDecimal(0));
  const bear = medians[0]!.div(total).toDecimalPlaces(4);
  const bull = medians[2]!.div(total).toDecimalPlaces(4);
  const base = toDecimal(1).minus(bear).minus(bull);
  const spreadOf = (j: number) => {
    const col = values.map((v) => v[j]!);
    return col.reduce((m, x) => (x.greaterThan(m) ? x : m)).minus(col.reduce((m, x) => (x.lessThan(m) ? x : m)));
  };
  const spread = { bear: spreadOf(0), base: spreadOf(1), bull: spreadOf(2) };
  const maxSpread = [spread.bear, spread.base, spread.bull].reduce((m, x) => (x.greaterThan(m) ? x : m));
  return { weights: { bear, base, bull }, spread, maxSpread };
}
