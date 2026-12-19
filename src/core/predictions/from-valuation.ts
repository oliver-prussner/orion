import { addYears, plainDate, SCENARIO_NAMES, toDecimal, type PlainDate, type ScenarioName } from "@/core/finance";
import type { ValuationInputs, ValuationOutputs } from "@/core/valuation/inputs";

/**
 * Predictions read from a valuation version (issue #196). Pure: the same
 * version always gives the same predictions, so the ledger can be rebuilt and
 * checked. A version gives predictions only when it was compared with a price
 * and given scenario probabilities.
 */

export type PredictionKind = "scenario_probabilities" | "expected_return";

/** Holding period (years) for the scenario probabilities: the middle expected-return horizon. */
export const SCENARIO_HORIZON_YEARS = 3;

export interface ScenarioPrediction {
  readonly price: string;
  readonly currency: string;
  readonly scenarios: readonly { readonly name: ScenarioName; readonly probability: string; readonly valuePerShare: string; readonly discountRate: string; readonly valueAtHorizon: string }[];
}

export interface ExpectedReturnPrediction {
  readonly price: string;
  readonly currency: string;
  readonly annualReturn: string;
  readonly expectedValue: string;
}

export interface NewPrediction {
  readonly kind: PredictionKind;
  readonly securityId: string;
  readonly valuationVersionId: string;
  readonly horizonYears: number;
  readonly madeOn: PlainDate;
  readonly knownAt: Date;
  readonly resolvesOn: PlainDate;
  readonly statement: string;
  readonly prediction: ScenarioPrediction | ExpectedReturnPrediction;
  readonly resolutionRule: { readonly rule: string; readonly description: string };
  readonly riskTier: string | null;
}

export interface VersionForPredictions {
  readonly id: string;
  readonly securityId: string;
  readonly versionNumber: number;
  readonly asOf: PlainDate;
  readonly createdAt: Date;
  readonly currency: string;
  readonly inputs: Pick<ValuationInputs, "weights" | "scenarios" | "riskTier">;
  readonly outputs: Pick<ValuationOutputs, "price" | "scenarios">;
}

const pct = (fraction: string) => `${toDecimal(fraction).times(100).toFixed(1)}%`;

export const RESOLUTION_RULES = {
  scenario_nearest: "Closest scenario: at the end of the holding period, take the last close on or before the date (no more than 10 days earlier), adjust for splits and add dividends paid since the start. The scenario whose value grown at its own discount rate is closest to that figure is the one that happened. Scored with the Brier score.",
  realised_return: "Realised yearly return: at the end of the holding period, take the last close on or before the date (no more than 10 days earlier), adjust for splits, add dividends paid since the start (not reinvested), and work out the yearly return from the starting price. Error = realised minus expected.",
} as const;

export function predictionsFromVersion(v: VersionForPredictions): NewPrediction[] {
  const price = v.outputs.price;
  const weights = v.inputs.weights;
  if (!price || !weights) return [];
  const madeOn = price.priceDate ? plainDate(price.priceDate) : v.asOf;
  const base = { securityId: v.securityId, valuationVersionId: v.id, madeOn, knownAt: v.createdAt, riskTier: v.inputs.riskTier ?? null };
  const label = `valuation version ${v.versionNumber}`;
  const result: NewPrediction[] = [];

  const h = SCENARIO_HORIZON_YEARS;
  const scenarios = SCENARIO_NAMES.map((name) => {
    const valuePerShare = v.outputs.scenarios[name].valuePerShare;
    const discountRate = v.inputs.scenarios[name].discountRate;
    const valueAtHorizon = toDecimal(valuePerShare).times(toDecimal(1).plus(toDecimal(discountRate)).pow(h));
    return { name, probability: toDecimal(weights[name]).toString(), valuePerShare: toDecimal(valuePerShare).toString(), discountRate: toDecimal(discountRate).toString(), valueAtHorizon: valueAtHorizon.toString() };
  });
  result.push({
    ...base,
    kind: "scenario_probabilities",
    horizonYears: h,
    resolvesOn: addYears(madeOn, h),
    statement: `From ${label}: over ${h} years, bear ${pct(scenarios[0]!.probability)}, base ${pct(scenarios[1]!.probability)}, bull ${pct(scenarios[2]!.probability)}.`,
    prediction: { price: price.price, currency: v.currency, scenarios },
    resolutionRule: { rule: "scenario_nearest", description: RESOLUTION_RULES.scenario_nearest },
  });

  for (const r of price.expectedReturns ?? []) {
    result.push({
      ...base,
      kind: "expected_return",
      horizonYears: r.years,
      resolvesOn: addYears(madeOn, r.years),
      statement: `From ${label}: expected yearly return over ${r.years} year${r.years === 1 ? "" : "s"} of ${pct(r.annualReturn)} from ${price.price} ${v.currency}.`,
      prediction: { price: price.price, currency: v.currency, annualReturn: r.annualReturn, expectedValue: r.expectedValue },
      resolutionRule: { rule: "realised_return", description: RESOLUTION_RULES.realised_return },
    });
  }
  return result;
}
