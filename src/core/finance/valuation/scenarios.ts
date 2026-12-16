import { toDecimal, type Decimal, type DecimalInput } from "../decimal";
import { discountedCashFlow, type DcfInputs, type DcfResult } from "./dcf";
import { ValuationError } from "./errors";

/**
 * Bear, base and bull scenarios (PRODUCT_SPEC §5): each is a full set of
 * explicit DCF inputs, never a percentage haircut of the base case.
 */
export const SCENARIO_NAMES = ["bear", "base", "bull"] as const;
export type ScenarioName = (typeof SCENARIO_NAMES)[number];

export interface ScenarioSet {
  readonly bear: DcfInputs;
  readonly base: DcfInputs;
  readonly bull: DcfInputs;
  /** Optional probabilities that sum to exactly 1. */
  readonly weights?: { readonly bear: DecimalInput; readonly base: DecimalInput; readonly bull: DecimalInput };
}

export interface ScenarioResults {
  readonly results: { readonly [K in ScenarioName]: DcfResult };
  /** Lowest and highest value per share across the three scenarios. */
  readonly low: Decimal;
  readonly high: Decimal;
  /** Probability-weighted value per share, when weights were given. */
  readonly weightedValuePerShare: Decimal | null;
  /** False when bear > base or base > bull, which usually means the assumptions are mislabelled. */
  readonly ordered: boolean;
}

export function valueScenarios(set: ScenarioSet): ScenarioResults {
  const currencies = new Set(SCENARIO_NAMES.map((n) => set[n].currency));
  if (currencies.size !== 1) throw new ValuationError("All scenarios must use the same currency.");
  const results = { bear: discountedCashFlow(set.bear), base: discountedCashFlow(set.base), bull: discountedCashFlow(set.bull) };
  const values = SCENARIO_NAMES.map((n) => results[n].valuePerShare);

  let weightedValuePerShare: Decimal | null = null;
  if (set.weights) {
    const w = SCENARIO_NAMES.map((n) => toDecimal(set.weights![n]));
    if (w.some((x) => x.isNegative())) throw new ValuationError("Scenario weights cannot be negative.");
    if (!w.reduce((s, x) => s.plus(x), toDecimal(0)).equals(1)) throw new ValuationError("Scenario weights must add up to 100%.");
    weightedValuePerShare = values.reduce((s, v, i) => s.plus(v.times(w[i]!)), toDecimal(0));
  }
  return {
    results,
    low: values.reduce((a, b) => (b.lessThan(a) ? b : a)),
    high: values.reduce((a, b) => (b.greaterThan(a) ? b : a)),
    weightedValuePerShare,
    ordered: values[0]!.lessThanOrEqualTo(values[1]!) && values[1]!.lessThanOrEqualTo(values[2]!),
  };
}
