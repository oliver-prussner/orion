import { z } from "zod";
import {
  assessPrice,
  currency as toCurrency,
  downsideToUpside,
  EXPECTED_RETURN_METHOD_VERSION,
  expectedReturns,
  impliedDiscountRate,
  isCurrencyCode,
  medianOfPasses,
  reverseDcf,
  SCENARIO_NAMES,
  scenarioGrowthRate,
  sensitivityTable,
  toDecimal,
  valueScenarios,
  ValuationError,
  wacc,
  type DcfInputs,
  type DcfResult,
  type Decimal,
  type DecimalInput,
  type ReverseDcfAssumption,
  type ScenarioName,
  type ScenarioSet,
} from "@/core/finance";

/**
 * The stored input snapshot of one valuation version (PRODUCT_SPEC §5
 * Integrity, issue #45). Every number is a plain decimal string so the JSON is
 * exact; running `runValuation` on the same snapshot always gives the same
 * outputs. Validated with Zod wherever it crosses a boundary (form, database,
 * Chat tools).
 */

/** Risk tiers (PRODUCT_SPEC §17): chosen by ollie with a reason, never computed. */
export const RISK_TIERS = ["quality", "value", "growth", "speculative"] as const;
export type RiskTier = (typeof RISK_TIERS)[number];

const decimalString = z
  .string()
  .trim()
  .regex(/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/, "Use a plain number, e.g. 0.08 or 1250.5.");

const yearSchema = z.object({
  label: z.string().trim().min(1).max(20),
  revenueGrowth: decimalString,
  ebitMargin: decimalString,
  taxRate: decimalString,
  depreciationToRevenue: decimalString,
  capexToRevenue: decimalString,
  netWorkingCapitalToRevenue: decimalString,
});

const terminalSchema = z.discriminatedUnion("method", [
  z.object({ method: z.literal("perpetuity_growth"), growthRate: decimalString }),
  z.object({ method: z.literal("exit_multiple"), evToEbitda: decimalString }),
]);

const scenarioSchema = z.object({
  discountRate: decimalString,
  terminal: terminalSchema,
  years: z.array(yearSchema).min(1).max(30),
  /** Why these assumptions: ollie's words or a labelled Orion assumption. */
  rationale: z.string().trim().max(2000).default(""),
});

const waccSchema = z.object({
  riskFreeRate: decimalString,
  equityRiskPremium: decimalString,
  beta: decimalString,
  additionalPremium: decimalString.optional(),
  preTaxCostOfDebt: decimalString,
  taxRate: decimalString,
  equityValue: decimalString,
  debtValue: decimalString,
});

export const valuationInputsSchema = z.object({
  /** Snapshot format version, bumped if the shape ever changes. */
  format: z.literal(1),
  currency: z.string().refine(isCurrencyCode, "Unsupported currency."),
  /** Multiplier for every amount except shares and the price (e.g. "1000000" for millions). */
  unit: decimalString,
  timing: z.enum(["end_of_year", "mid_year"]),
  baseRevenue: decimalString,
  baseNetWorkingCapital: decimalString,
  debt: decimalString,
  cash: decimalString,
  otherClaims: decimalString.default("0"),
  nonOperatingAssets: decimalString.default("0"),
  /** Actual number of diluted shares. */
  sharesOutstanding: decimalString,
  scenarios: z.object({ bear: scenarioSchema, base: scenarioSchema, bull: scenarioSchema }),
  weights: z.object({ bear: decimalString, base: decimalString, bull: decimalString }).optional(),
  /**
   * Three independent passes at the probabilities (issue #242). When given,
   * `weights` is their median per scenario (see medianOfPasses) and the spread
   * shows the uncertainty.
   */
  weightPasses: z.array(z.object({ bear: decimalString, base: decimalString, bull: decimalString })).length(3).optional(),
  /** The WACC build-up behind the base discount rate, when ollie worked it out. */
  wacc: waccSchema.optional(),
  /** Share price the valuation is compared with, per share in `currency`. */
  price: decimalString.optional(),
  priceDate: z.iso.date().optional(),
  requiredMarginOfSafety: decimalString.default("0.25"),
  /** ollie's risk tier for the idea (issue #192), always with a reason. */
  riskTier: z.enum(RISK_TIERS).optional(),
  riskTierReason: z.string().trim().max(1000).optional(),
})
  .refine((v) => !v.riskTier || (v.riskTierReason ?? "").length > 0, { message: "Give a reason for the risk tier.", path: ["riskTierReason"] })
  .superRefine((v, ctx) => {
    if (!v.weightPasses) return;
    let median;
    try {
      median = medianOfPasses(v.weightPasses);
    } catch (error) {
      ctx.addIssue({ code: "custom", message: error instanceof Error ? error.message : "The passes are not valid.", path: ["weightPasses"] });
      return;
    }
    const w = v.weights;
    if (!w || SCENARIO_NAMES.some((n) => !toDecimal(w[n]).equals(median.weights[n]))) {
      ctx.addIssue({ code: "custom", message: `With three passes, the probabilities must be their median: bear ${median.weights.bear}, base ${median.weights.base}, bull ${median.weights.bull}.`, path: ["weights"] });
    }
  });

/** Sets `weights` to the median of `weightPasses` when the passes are given and the weights are not (issue #242). */
export function withMedianWeights<T extends { weights?: Record<ScenarioName, string>; weightPasses?: readonly Record<ScenarioName, string>[] }>(inputs: T): T {
  if (!inputs.weightPasses || inputs.weights) return inputs;
  let median;
  try {
    median = medianOfPasses(inputs.weightPasses);
  } catch {
    return inputs; // validation reports the problem
  }
  return { ...inputs, weights: { bear: median.weights.bear.toString(), base: median.weights.base.toString(), bull: median.weights.bull.toString() } };
}
export type ValuationInputs = z.infer<typeof valuationInputsSchema>;

export function parseValuationInputs(value: unknown): ValuationInputs {
  return valuationInputsSchema.parse(value);
}

function dcfInputs(inputs: ValuationInputs, name: ScenarioName): DcfInputs {
  const s = inputs.scenarios[name];
  return {
    currency: toCurrency(inputs.currency),
    unit: inputs.unit,
    baseRevenue: inputs.baseRevenue,
    baseNetWorkingCapital: inputs.baseNetWorkingCapital,
    years: s.years,
    discountRate: s.discountRate,
    timing: inputs.timing,
    terminal: s.terminal,
    debt: inputs.debt,
    cash: inputs.cash,
    otherClaims: inputs.otherClaims,
    nonOperatingAssets: inputs.nonOperatingAssets,
    sharesOutstanding: inputs.sharesOutstanding,
  };
}

export function scenarioSet(inputs: ValuationInputs): ScenarioSet {
  return {
    bear: dcfInputs(inputs, "bear"),
    base: dcfInputs(inputs, "base"),
    bull: dcfInputs(inputs, "bull"),
    weights: inputs.weights,
  };
}

/** A London price this many times above even the bull value is in pence, not pounds. */
const PENCE_TIMES = 10;

/** A value this many times away from the share price says a figure is in the wrong unit, not that the shares are cheap. */
const WRONG_UNIT_TIMES = 50;

/**
 * Why a valuation cannot be right, or null (D-142). The accounts are entered in
 * millions and the shares as a full count, so 10 for 10,000,000 shares values
 * each at a million times its worth without any formula failing.
 */
export function wrongUnitProblem(inputs: ValuationInputs, outputs: ValuationOutputs): string | null {
  if (!outputs.price) return null;
  const price = toDecimal(outputs.price.price);
  const base = toDecimal(outputs.scenarios.base.valuePerShare);
  const bull = toDecimal(outputs.scenarios.bull.valuePerShare);
  // London quotes shares in pence, which only this comparison can notice.
  if (inputs.currency === "GBP" && bull.greaterThan(0) && bull.times(PENCE_TIMES).lessThan(price))
    return `The price of ${price.toString()} is more than ${PENCE_TIMES} times the bull value of ${bull.toSignificantDigits(4).toFixed()} a share, so it is probably in pence. Give it in pounds: ${price.dividedBy(100).toString()}.`;
  const high = base.greaterThan(price.times(WRONG_UNIT_TIMES));
  const low = bull.greaterThan(0) && bull.times(WRONG_UNIT_TIMES).lessThan(price);
  if (!high && !low) return null;
  const marketValue = price.times(toDecimal(inputs.sharesOutstanding));
  return `The ${high ? "base" : "bull"} value of ${(high ? base : bull).toSignificantDigits(4).toFixed()} a share is more than ${WRONG_UNIT_TIMES} times ${high ? "above" : "below"} the price of ${price.toString()}, so a figure is probably in the wrong unit. At ${inputs.sharesOutstanding} shares the whole company costs ${marketValue.toDecimalPlaces(0).toFixed()} ${outputs.currency}: give sharesOutstanding as the full number of shares, the accounts in units of ${inputs.unit}, and the price in ${outputs.currency}, not cents.`;
}

/** Outputs stored with a version; all numbers as decimal strings (full precision). */
export interface ValuationOutputs {
  readonly currency: string;
  readonly scenarios: Record<ScenarioName, ScenarioOutput>;
  readonly low: string;
  readonly high: string;
  readonly weightedValuePerShare: string | null;
  readonly ordered: boolean;
  readonly wacc: { costOfEquity: string; afterTaxCostOfDebt: string; equityWeight: string; debtWeight: string; wacc: string } | null;
  readonly price: PriceOutput | null;
  /** Base-case value per share across discount rate (rows) and terminal growth or exit multiple (columns). */
  readonly sensitivity: {
    rowVariable: string;
    columnVariable: string;
    rows: string[];
    columns: string[];
    cells: ({ value: string } | { error: string })[][];
  };
}

export interface ScenarioOutput {
  readonly valuePerShare: string;
  readonly enterpriseValue: string;
  readonly equityValue: string;
  readonly netDebt: string;
  readonly terminalValue: string;
  readonly presentValueOfTerminalValue: string;
  readonly terminalShareOfEnterpriseValue: string;
  readonly impliedTerminalMultiple: string | null;
  readonly impliedTerminalGrowth: string | null;
  readonly years: {
    label: string;
    revenue: string;
    ebit: string;
    nopat: string;
    ebitda: string;
    freeCashFlow: string;
    presentValue: string;
  }[];
}

export interface PriceOutput {
  readonly price: string;
  readonly priceDate: string | null;
  readonly marginOfSafety: string;
  readonly upside: string;
  readonly entryPrice: string;
  readonly position: string;
  /** The yearly return the price implies if the base case comes true; null when no rate fits. */
  readonly impliedReturn: string | null;
  /** Margin of safety at the bear and bull values, so the spread of outcomes is visible. */
  readonly bearUpside: string;
  readonly bullUpside: string;
  /**
   * Reverse DCF on the base case: the single revenue growth (or EBIT margin) across
   * the forecast years that the price needs, other inputs unchanged. Absent on
   * versions saved before it existed; `error` when no value in the range fits.
   */
  readonly reverse?: { readonly revenueGrowth: ReverseOutput; readonly ebitMargin: ReverseOutput };
  /** Fall to the bear value and rise to the bull value, as fractions of the price (issue #192). */
  readonly downsideToUpside?: { readonly downside: string; readonly upside: string; readonly ratio: string | null };
  /** Probability-weighted expected annual returns over 1, 3 and 5 years; only when probabilities were given. */
  readonly expectedReturns?: { readonly years: number; readonly expectedValue: string; readonly annualReturn: string }[];
  /** Why expected returns could not be worked out. */
  readonly expectedReturnsError?: string;
  /** Method of the expected returns (D-034); absent on versions saved with method 1, which grew the bear value too. */
  readonly expectedReturnsMethod?: number;
}

function expectedReturnsOutput(
  inputs: ValuationInputs,
  results: Record<ScenarioName, { readonly valuePerShare: DecimalInput }>,
  price: ReturnType<typeof toDecimal>,
): Pick<PriceOutput, "expectedReturns" | "expectedReturnsError" | "expectedReturnsMethod"> {
  if (!inputs.weights) return {};
  try {
    const outcomes = SCENARIO_NAMES.map((n) => ({ valuePerShare: results[n].valuePerShare, growthRate: scenarioGrowthRate(n, inputs.scenarios[n].discountRate), probability: inputs.weights![n] }));
    return {
      expectedReturns: expectedReturns(outcomes, price).map((h) => ({ years: h.years, expectedValue: s(h.expectedValue), annualReturn: s(h.annualReturn) })),
      expectedReturnsMethod: EXPECTED_RETURN_METHOD_VERSION,
    };
  } catch (error) {
    if (!(error instanceof ValuationError)) throw error;
    return { expectedReturnsError: error.message };
  }
}

/**
 * A saved version's outputs as they are read. Versions with a scenario value
 * below zero were saved without expected returns, and some with a loss of more
 * than the price; both are worked out again from the saved values, counting
 * such a share as worth nothing (D-100). What is stored never changes.
 */
export function readOutputs(inputs: ValuationInputs, outputs: ValuationOutputs): ValuationOutputs {
  const { price, scenarios } = outputs;
  if (!price || !SCENARIO_NAMES.some((n) => toDecimal(scenarios[n].valuePerShare).isNegative())) return outputs;
  const d = downsideToUpside(scenarios.bear.valuePerShare, scenarios.bull.valuePerShare, price.price);
  return {
    ...outputs,
    price: {
      ...price,
      expectedReturnsError: undefined,
      ...expectedReturnsOutput(inputs, scenarios, toDecimal(price.price)),
      downsideToUpside: { downside: s(d.downside), upside: s(d.upside), ratio: d.ratio ? s(d.ratio) : null },
    },
  };
}

export type ReverseOutput = { readonly implied: string; readonly entered: string; readonly gap: string; readonly monotonic: boolean } | { readonly error: string };

function reverseOutput(inputs: DcfInputs, price: string, assumption: ReverseDcfAssumption): ReverseOutput {
  try {
    const r = reverseDcf(inputs, price, assumption);
    return { implied: s(r.implied), entered: s(r.entered), gap: s(r.gap), monotonic: r.monotonic };
  } catch (error) {
    if (!(error instanceof ValuationError)) throw error;
    return { error: error.message };
  }
}

const s = (d: { toString(): string }) => d.toString();

function scenarioOutput(r: DcfResult): ScenarioOutput {
  return {
    valuePerShare: s(r.valuePerShare),
    enterpriseValue: s(r.enterpriseValue),
    equityValue: s(r.equityValue),
    netDebt: s(r.netDebt),
    terminalValue: s(r.terminalValue),
    presentValueOfTerminalValue: s(r.presentValueOfTerminalValue),
    terminalShareOfEnterpriseValue: s(r.terminalShareOfEnterpriseValue),
    impliedTerminalMultiple: r.impliedTerminalMultiple ? s(r.impliedTerminalMultiple) : null,
    impliedTerminalGrowth: r.impliedTerminalGrowth ? s(r.impliedTerminalGrowth) : null,
    years: r.years.map((y) => ({
      label: y.label,
      revenue: s(y.revenue),
      ebit: s(y.ebit),
      nopat: s(y.nopat),
      ebitda: s(y.ebitda),
      freeCashFlow: s(y.freeCashFlow),
      presentValue: s(y.presentValue),
    })),
  };
}

function steps(centre: string, step: string, count = 2): string[] {
  const c = toDecimal(centre);
  const st = toDecimal(step);
  const values: string[] = [];
  for (let i = -count; i <= count; i++) values.push(c.plus(st.times(i)).toString());
  return values;
}

/** The value per share in each case and nothing else: for lists, where the full valuation would be worked out many times over. */
export function scenarioValues(inputs: ValuationInputs): Record<"bear" | "base" | "bull", Decimal> {
  const { bear, base, bull } = valueScenarios(scenarioSet(inputs)).results;
  return { bear: bear.valuePerShare, base: base.valuePerShare, bull: bull.valuePerShare };
}

/**
 * Runs the deterministic valuation for a snapshot. Throws ValuationError (with
 * a message for ollie) when the inputs cannot be valued.
 */
export function runValuation(inputs: ValuationInputs): ValuationOutputs {
  const set = scenarioSet(inputs);
  const result = valueScenarios(set);
  const base = inputs.scenarios.base;

  const waccResult = inputs.wacc ? wacc(inputs.wacc) : null;

  const columnVariable = base.terminal.method === "perpetuity_growth" ? "terminalGrowth" : "exitMultiple";
  const columnCentre = base.terminal.method === "perpetuity_growth" ? base.terminal.growthRate : base.terminal.evToEbitda;
  const table = sensitivityTable(
    set.base,
    { variable: "discountRate", values: steps(base.discountRate, "0.01") },
    { variable: columnVariable, values: steps(columnCentre, columnVariable === "terminalGrowth" ? "0.005" : "1") },
  );

  let price: PriceOutput | null = null;
  if (inputs.price !== undefined) {
    const baseValue = result.results.base.valuePerShare;
    if (!baseValue.greaterThan(0)) throw new ValuationError("The base case value per share is not above zero, so it cannot be compared with the price.");
    const a = assessPrice(baseValue, inputs.price, inputs.requiredMarginOfSafety);
    let impliedReturn: string | null = null;
    try {
      impliedReturn = s(impliedDiscountRate(set.base, inputs.price));
    } catch (error) {
      if (!(error instanceof ValuationError)) throw error;
    }
    const p = toDecimal(inputs.price);
    price = {
      price: s(p),
      priceDate: inputs.priceDate ?? null,
      marginOfSafety: s(a.marginOfSafety),
      upside: s(a.upside),
      entryPrice: s(a.entryPrice),
      position: a.position,
      impliedReturn,
      bearUpside: s(result.results.bear.valuePerShare.dividedBy(p).minus(1)),
      bullUpside: s(result.results.bull.valuePerShare.dividedBy(p).minus(1)),
      reverse: { revenueGrowth: reverseOutput(set.base, s(p), "revenue_growth"), ebitMargin: reverseOutput(set.base, s(p), "ebit_margin") },
      downsideToUpside: (() => {
        const d = downsideToUpside(result.results.bear.valuePerShare, result.results.bull.valuePerShare, p);
        return { downside: s(d.downside), upside: s(d.upside), ratio: d.ratio ? s(d.ratio) : null };
      })(),
      ...expectedReturnsOutput(inputs, result.results, p),
    };
  }

  return {
    currency: inputs.currency,
    scenarios: {
      bear: scenarioOutput(result.results.bear),
      base: scenarioOutput(result.results.base),
      bull: scenarioOutput(result.results.bull),
    },
    low: s(result.low),
    high: s(result.high),
    weightedValuePerShare: result.weightedValuePerShare ? s(result.weightedValuePerShare) : null,
    ordered: result.ordered,
    wacc: waccResult
      ? {
          costOfEquity: s(waccResult.costOfEquity),
          afterTaxCostOfDebt: s(waccResult.afterTaxCostOfDebt),
          equityWeight: s(waccResult.equityWeight),
          debtWeight: s(waccResult.debtWeight),
          wacc: s(waccResult.wacc),
        }
      : null,
    price,
    sensitivity: {
      rowVariable: "discountRate",
      columnVariable,
      rows: table.rows.values.map(s),
      columns: table.columns.values.map(s),
      cells: table.cells.map((row) => row.map((c) => ("valuePerShare" in c ? { value: s(c.valuePerShare) } : { error: c.error }))),
    },
  };
}

/** Forecast rows stored with a version (later compared with reported outcomes, Stage C). */
export interface ForecastRow {
  readonly scenario: ScenarioName;
  readonly year: number;
  readonly fiscalPeriod: string;
  readonly metric: "revenue" | "ebit" | "free_cash_flow";
  /** In `currency`, whole units (value x unit). */
  readonly value: string;
}

export function forecastRows(inputs: ValuationInputs, outputs: ValuationOutputs): ForecastRow[] {
  const unit = toDecimal(inputs.unit);
  return SCENARIO_NAMES.flatMap((scenario) =>
    outputs.scenarios[scenario].years.flatMap((y, i) => [
      { scenario, year: i + 1, fiscalPeriod: y.label, metric: "revenue" as const, value: s(toDecimal(y.revenue).times(unit)) },
      { scenario, year: i + 1, fiscalPeriod: y.label, metric: "ebit" as const, value: s(toDecimal(y.ebit).times(unit)) },
      { scenario, year: i + 1, fiscalPeriod: y.label, metric: "free_cash_flow" as const, value: s(toDecimal(y.freeCashFlow).times(unit)) },
    ]),
  );
}
