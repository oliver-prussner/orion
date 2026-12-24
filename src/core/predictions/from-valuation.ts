import { addYears, plainDate, SCENARIO_NAMES, scenarioGrowthRate, toDecimal, type PlainDate, type ScenarioName } from "@/core/finance";
import type { ValuationInputs, ValuationOutputs } from "@/core/valuation/inputs";
import type { ExplorerInputs, ExplorerOutputs } from "@/core/valuation/explorer-inputs";

/**
 * Predictions read from a valuation version (issue #196). Pure: the same
 * version always gives the same predictions, so the ledger can be rebuilt and
 * checked. A version gives predictions only when it was compared with a price
 * and given scenario probabilities.
 */

/**
 * scenario_probabilities: which of bear, base and bull the company's reported
 * results came closest to (method 2; method 1 rows used the price).
 * price_convergence: which scenario value the share price came closest to, a
 * separate, labelled measure of the market, not of the forecast.
 * expected_return: the realised yearly return against the expected one.
 */
export type PredictionKind = "scenario_probabilities" | "price_convergence" | "expected_return";

/** Method of predictions recorded now (D-034). Method 1 rows (no `method` in their rule) resolved scenarios on price. */
export const PREDICTION_METHOD_VERSION = 2;

/** Holding period (years) for the scenario probabilities: the middle expected-return horizon. */
export const SCENARIO_HORIZON_YEARS = 3;

export interface ScenarioPrediction {
  readonly price: string;
  readonly currency: string;
  readonly scenarios: readonly { readonly name: ScenarioName; readonly probability: string; readonly valuePerShare: string; readonly discountRate: string; readonly valueAtHorizon: string }[];
}

/** Reported results each scenario forecast for one year, in whole currency units. */
export interface FundamentalsTarget {
  readonly fiscalPeriod: string;
  readonly metrics: readonly { readonly metric: "revenue" | "ebit"; readonly bear: string; readonly base: string; readonly bull: string }[];
}

/** Scenario probabilities resolved on reported results (method 2). */
export interface FundamentalsPrediction {
  readonly price: string;
  readonly currency: string;
  readonly scenarios: readonly { readonly name: ScenarioName; readonly probability: string }[];
  /** The three independent passes the probabilities are the median of (issue #242), scored too. */
  readonly passes?: readonly Readonly<Record<ScenarioName, string>>[];
  readonly target: FundamentalsTarget;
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
  readonly prediction: ScenarioPrediction | FundamentalsPrediction | ExpectedReturnPrediction;
  readonly resolutionRule: ResolutionRule;
  readonly riskTier: string | null;
}

export interface ResolutionRule {
  readonly rule: string;
  readonly description: string;
  /** Absent on method 1 rows. */
  readonly method?: number;
}

export interface VersionForPredictions {
  readonly id: string;
  readonly securityId: string;
  readonly versionNumber: number;
  readonly asOf: PlainDate;
  readonly createdAt: Date;
  readonly currency: string;
  readonly inputs: Pick<ValuationInputs, "weights" | "scenarios" | "riskTier" | "unit"> & { readonly weightPasses?: ValuationInputs["weightPasses"] };
  readonly outputs: Pick<ValuationOutputs, "price" | "scenarios">;
}

/**
 * An explorer version (issue #198) in the shape predictions read: it forecasts
 * no yearly results, so it records price convergence and expected returns only;
 * base and bull grow at the required return.
 */
export function explorerForPredictions(v: Omit<VersionForPredictions, "inputs" | "outputs"> & { inputs: Pick<ExplorerInputs, "weights" | "riskTier" | "requiredReturn">; outputs: Pick<ExplorerOutputs, "price" | "scenarios"> }): VersionForPredictions {
  const scenario = (name: ScenarioName) => ({ valuePerShare: v.outputs.scenarios[name].valuePerShare }) as unknown as ValuationOutputs["scenarios"]["base"];
  const inputScenario = { discountRate: v.inputs.requiredReturn } as unknown as ValuationInputs["scenarios"]["base"];
  return {
    ...v,
    // Casts: only valuePerShare and discountRate are read; with no forecast years, no results-based prediction is made.
    inputs: { weights: v.inputs.weights, riskTier: v.inputs.riskTier, unit: "1", scenarios: { bear: inputScenario, base: inputScenario, bull: inputScenario } },
    outputs: { price: v.outputs.price, scenarios: { bear: scenario("bear"), base: scenario("base"), bull: scenario("bull") } },
  };
}

const pct = (fraction: string) => `${toDecimal(fraction).times(100).toFixed(1)}%`;

export const RESOLUTION_RULES = {
  scenario_fundamentals:
    "Closest scenario on reported results: once the company has reported the forecast year (revenue and EBIT, recorded in Orion's outcomes), each scenario's distance is the average of |forecast - reported| / |reported| over the two figures. The nearest scenario is the one that happened. Scored with the Brier score. Waits until the results are recorded.",
  scenario_nearest:
    "Closest scenario on price: at the end of the holding period, take the last close on or before the date (no more than 10 days earlier), adjust for splits and add dividends paid since the start. The scenario whose value at the horizon (bear flat, base and bull grown at their discount rate) is closest to that figure is the one the market reached. A measure of the market, not of the forecast. Scored with the Brier score.",
  realised_return:
    "Realised yearly return: at the end of the holding period, take the last close on or before the date (no more than 10 days earlier), adjust for splits, add dividends paid since the start (not reinvested), and work out the yearly return from the starting price. Error = realised minus expected.",
} as const;

const rule = (id: keyof typeof RESOLUTION_RULES, method = PREDICTION_METHOD_VERSION): ResolutionRule => ({ rule: id, description: RESOLUTION_RULES[id], method });

/** The forecast year nearest the horizon (or the last one, if the forecast is shorter), with each scenario's revenue and EBIT. */
function fundamentalsTarget(v: VersionForPredictions, horizon: number): FundamentalsTarget | null {
  const unit = toDecimal(v.inputs.unit);
  const years = SCENARIO_NAMES.map((n) => v.outputs.scenarios[n].years ?? []);
  const count = Math.min(...years.map((y) => y.length));
  if (count === 0) return null;
  const index = Math.min(horizon, count) - 1;
  const label = years[1]![index]!.label;
  if (years.some((y) => y[index]!.label !== label)) return null;
  const metric = (m: "revenue" | "ebit") => {
    const [bear, base, bull] = years.map((y) => toDecimal(y[index]![m]).times(unit).toString());
    return { metric: m, bear: bear!, base: base!, bull: bull! };
  };
  return { fiscalPeriod: label, metrics: [metric("revenue"), metric("ebit")] };
}

export function predictionsFromVersion(v: VersionForPredictions): NewPrediction[] {
  const price = v.outputs.price;
  const weights = v.inputs.weights;
  if (!price || !weights) return [];
  const madeOn = price.priceDate ? plainDate(price.priceDate) : v.asOf;
  const base = { securityId: v.securityId, valuationVersionId: v.id, madeOn, knownAt: v.createdAt, riskTier: v.inputs.riskTier ?? null };
  const label = `valuation version ${v.versionNumber}`;
  const result: NewPrediction[] = [];
  const h = SCENARIO_HORIZON_YEARS;
  const odds = `bear ${pct(weights.bear)}, base ${pct(weights.base)}, bull ${pct(weights.bull)}`;

  const target = fundamentalsTarget(v, h);
  if (target) {
    result.push({
      ...base,
      kind: "scenario_probabilities",
      horizonYears: h,
      resolvesOn: addYears(madeOn, h),
      statement: `From ${label}: reported results for ${target.fiscalPeriod} land nearest bear ${pct(weights.bear)}, base ${pct(weights.base)}, bull ${pct(weights.bull)}.`,
      prediction: {
        price: price.price,
        currency: v.currency,
        scenarios: SCENARIO_NAMES.map((name) => ({ name, probability: toDecimal(weights[name]).toString() })),
        target,
        ...(v.inputs.weightPasses ? { passes: v.inputs.weightPasses.map((p) => ({ bear: toDecimal(p.bear).toString(), base: toDecimal(p.base).toString(), bull: toDecimal(p.bull).toString() })) } : {}),
      },
      resolutionRule: rule("scenario_fundamentals"),
    });
  }

  const scenarios = SCENARIO_NAMES.map((name) => {
    const valuePerShare = v.outputs.scenarios[name].valuePerShare;
    const discountRate = v.inputs.scenarios[name].discountRate;
    const valueAtHorizon = toDecimal(valuePerShare).times(toDecimal(1).plus(scenarioGrowthRate(name, discountRate)).pow(h));
    return { name, probability: toDecimal(weights[name]).toString(), valuePerShare: toDecimal(valuePerShare).toString(), discountRate: toDecimal(discountRate).toString(), valueAtHorizon: valueAtHorizon.toString() };
  });
  result.push({
    ...base,
    kind: "price_convergence",
    horizonYears: h,
    resolvesOn: addYears(madeOn, h),
    statement: `From ${label}: in ${h} years the share price reaches nearest ${odds}.`,
    prediction: { price: price.price, currency: v.currency, scenarios },
    resolutionRule: rule("scenario_nearest"),
  });

  // Expected returns stored before method 2 keep method 1 on their predictions.
  const returnsMethod = price.expectedReturnsMethod ?? 1;
  for (const r of price.expectedReturns ?? []) {
    result.push({
      ...base,
      kind: "expected_return",
      horizonYears: r.years,
      resolvesOn: addYears(madeOn, r.years),
      statement: `From ${label}: yearly return over ${r.years} year${r.years === 1 ? "" : "s"} of ${pct(r.annualReturn)} from ${price.price} ${v.currency} if the price reaches the weighted value.`,
      prediction: { price: price.price, currency: v.currency, annualReturn: r.annualReturn, expectedValue: r.expectedValue },
      resolutionRule: rule("realised_return", returnsMethod),
    });
  }
  return result;
}
