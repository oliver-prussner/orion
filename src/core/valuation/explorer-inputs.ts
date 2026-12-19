import { z } from "zod";
import {
  assessPrice,
  downsideToUpside,
  EXPECTED_RETURN_METHOD_VERSION,
  expectedReturns,
  explorerScenarios,
  isCurrencyCode,
  milestoneAsExplorerAsset,
  milestoneRiskedValue,
  SCENARIO_NAMES,
  scenarioGrowthRate,
  toDecimal,
  ValuationError,
  type Decimal,
  type MilestoneValue,
  type RiskedNav,
  type ScenarioName,
} from "@/core/finance";
import { RISK_TIERS, type PriceOutput } from "./inputs";

/**
 * The stored input snapshot of an explorer valuation version (Stage C, issue
 * #198; PRODUCT_SPEC §19): the valuation method for companies whose cash flows
 * cannot be forecast, chosen instead of a DCF. Projects are valued if developed
 * and risked by ollie's chance; bear = every project fails, base = ollie's
 * chances, bull = every project is built (`explorerScenarios`). Numbers are
 * plain decimal strings, so the same snapshot always gives the same outputs.
 */

const decimalString = z
  .string()
  .trim()
  .regex(/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/, "Use a plain number, e.g. 0.08 or 1250.5.");

const yearsNumber = z.number().min(0, "Years cannot be negative.").max(50, "At most 50 years.");

/** A gate the project must pass (a trial phase, an approval), in `unit`s. */
const phaseSchema = z.object({
  name: z.string().trim().min(1, "Name every phase.").max(100),
  cost: decimalString,
  yearsFromNow: yearsNumber,
  /** Chance the phase passes, from 0 to 1. */
  probability: decimalString,
});

/**
 * Milestones for a drug developer or any project that must pass gates
 * (issue #198, review I6). When present they are the source of the project's
 * value and chance: value = milestone-risked value (rNPV) ÷ chance of launch,
 * chance = chance of passing every phase (`milestoneAsExplorerAsset`).
 */
const milestonesSchema = z.object({
  phases: z.array(phaseSchema).min(1, "Add at least one phase.").max(6),
  /** Value at launch of the commercial cash flows (their NPV at launch), company's share, in `unit`s. */
  valueAtLaunch: decimalString,
  yearsToLaunch: yearsNumber,
  /** Discount rate a year, as a fraction. */
  discountRate: decimalString,
});

const assetSchema = z.object({
  name: z.string().trim().min(1, "Name every project.").max(100),
  /** Value if developed, for the company's share, after its own build cost, in `unit`s. Derived from `milestones` when given. */
  unriskedValue: decimalString,
  /** ollie's chance it is developed, from 0 to 1. Derived from `milestones` when given. */
  probability: decimalString,
  /** Where the value comes from (a study, a peer, ollie's estimate) and why this chance. */
  rationale: z.string().trim().max(1000).default(""),
  milestones: milestonesSchema.optional(),
});
export type ExplorerMilestones = z.infer<typeof milestonesSchema>;

/** The milestone-risked value of a project's milestones, with amounts scaled from `unit`s to currency units. */
export function milestoneValue(name: string, m: ExplorerMilestones, unit: Decimal): MilestoneValue {
  return milestoneRiskedValue({
    name,
    phases: m.phases.map((p) => ({ name: p.name, cost: toDecimal(p.cost).times(unit), yearsFromNow: p.yearsFromNow, probabilityOfSuccess: p.probability })),
    valueAtLaunch: toDecimal(m.valueAtLaunch).times(unit),
    yearsToLaunch: m.yearsToLaunch,
    discountRate: m.discountRate,
  });
}

/** A project's value if developed (in `unit`s) and chance, from its milestones when it has them. */
export function explorerAssetTerms(
  asset: { name: string; unriskedValue: string; probability: string; milestones?: ExplorerMilestones },
  unit: Decimal,
): { unriskedValue: Decimal; probability: Decimal } {
  if (!asset.milestones) return { unriskedValue: toDecimal(asset.unriskedValue), probability: toDecimal(asset.probability) };
  const a = milestoneAsExplorerAsset(asset.name, milestoneValue(asset.name, asset.milestones, unit));
  return { unriskedValue: toDecimal(a.unriskedValue).dividedBy(unit), probability: toDecimal(a.probability) };
}

export const explorerInputsSchema = z
  .object({
    format: z.literal(1),
    method: z.literal("risked_nav"),
    currency: z.string().refine(isCurrencyCode, "Unsupported currency."),
    /** Multiplier for every amount except shares and prices (e.g. "1000000" for millions). */
    unit: decimalString,
    assets: z.array(assetSchema).min(1, "Add at least one project.").max(20),
    cash: decimalString,
    debt: decimalString,
    /** Present value of head office and other costs outside the projects. */
    corporateCosts: decimalString,
    /** Actual number of shares on issue. */
    sharesOnIssue: decimalString,
    /** Cash still to raise to fund the projects, in `unit`s; zero when funded. */
    fundingNeeded: decimalString.default("0"),
    /** Price per share the raise is assumed at. */
    issuePrice: decimalString.optional(),
    /** The yearly return ollie requires; the base and bull values grow at it in expected returns, the bear value is held flat (D-036). */
    requiredReturn: decimalString,
    weights: z.object({ bear: decimalString, base: decimalString, bull: decimalString }).optional(),
    price: decimalString.optional(),
    priceDate: z.iso.date().optional(),
    requiredMarginOfSafety: decimalString.default("0.25"),
    riskTier: z.enum(RISK_TIERS).optional(),
    riskTierReason: z.string().trim().max(1000).optional(),
    /** Where cash, debt and shares come from, e.g. "Appendix 5B, quarter ended 30 Sep 2027". */
    balanceSource: z.string().trim().min(1, "Say where cash, debt and shares come from.").max(500),
  })
  .refine((v) => !v.riskTier || (v.riskTierReason ?? "").length > 0, { message: "Give a reason for the risk tier.", path: ["riskTierReason"] });
export type ExplorerInputs = z.infer<typeof explorerInputsSchema>;

export function parseExplorerInputs(value: unknown): ExplorerInputs {
  return explorerInputsSchema.parse(value);
}

export interface ExplorerScenarioOutput {
  /** Value per share after the raise, never below zero (shareholders cannot lose more than the shares). */
  readonly valuePerShare: string;
  /** Before the zero floor; negative when debts and costs exceed what is left. */
  readonly navPerShare: string;
  readonly riskedAssetValue: string;
  readonly netAssetValue: string;
  readonly newShares: string;
  readonly dilution: string;
}

export interface ExplorerOutputs {
  readonly method: "risked_nav";
  readonly currency: string;
  readonly scenarios: Record<ScenarioName, ExplorerScenarioOutput>;
  readonly low: string;
  readonly high: string;
  readonly weightedValuePerShare: string | null;
  readonly ordered: true;
  /** Price comparison in the same shape as a DCF version's, without the DCF-only parts. */
  readonly price: PriceOutput | null;
}

const s = (d: { toString(): string }) => d.toString();
const ZERO = toDecimal(0);

function scenarioOutput(r: RiskedNav, unit: Decimal): ExplorerScenarioOutput {
  // riskedNav works in whole currency units, so amounts are scaled by `unit` before it runs.
  const nav = r.valuePerShare;
  return {
    valuePerShare: s(nav.isNegative() ? ZERO : nav),
    navPerShare: s(nav),
    riskedAssetValue: s(r.riskedAssetValue.dividedBy(unit)),
    netAssetValue: s(r.netAssetValue.dividedBy(unit)),
    newShares: s(r.newShares),
    dilution: s(r.dilution),
  };
}

/** Runs the explorer valuation for a snapshot; throws ValuationError with a message for ollie. */
export function runExplorerValuation(inputs: ExplorerInputs): ExplorerOutputs {
  const unit = toDecimal(inputs.unit);
  if (!unit.greaterThan(0)) throw new ValuationError("The unit must be above zero.");
  const scaled = (v: string) => toDecimal(v).times(unit);
  const result = explorerScenarios({
    assets: inputs.assets.map((a) => {
      const t = explorerAssetTerms(a, unit);
      return { name: a.name, unriskedValue: t.unriskedValue.times(unit), probability: t.probability };
    }),
    cash: scaled(inputs.cash),
    debt: scaled(inputs.debt),
    corporateCosts: scaled(inputs.corporateCosts),
    sharesOnIssue: inputs.sharesOnIssue,
    fundingNeeded: scaled(inputs.fundingNeeded),
    ...(inputs.issuePrice !== undefined ? { issuePrice: inputs.issuePrice } : {}),
  });
  const scenarios = { bear: scenarioOutput(result.bear, unit), base: scenarioOutput(result.base, unit), bull: scenarioOutput(result.bull, unit) };
  const value = (n: ScenarioName) => toDecimal(scenarios[n].valuePerShare);

  let weighted: Decimal | null = null;
  if (inputs.weights) {
    const w = SCENARIO_NAMES.map((n) => toDecimal(inputs.weights![n]));
    if (w.some((x) => x.isNegative())) throw new ValuationError("Scenario probabilities cannot be negative.");
    if (!w.reduce((a, b) => a.plus(b), ZERO).minus(1).abs().lessThan("0.000001")) throw new ValuationError("Scenario probabilities must add up to 100%.");
    weighted = SCENARIO_NAMES.reduce((sum, n, i) => sum.plus(value(n).times(w[i]!)), ZERO);
  }

  let price: PriceOutput | null = null;
  if (inputs.price !== undefined) {
    const baseValue = value("base");
    if (!baseValue.greaterThan(0)) throw new ValuationError("The base case value per share is not above zero, so it cannot be compared with the price.");
    const p = toDecimal(inputs.price);
    const a = assessPrice(baseValue, p, inputs.requiredMarginOfSafety);
    const d = downsideToUpside(value("bear"), value("bull"), p);
    let returns: Pick<PriceOutput, "expectedReturns" | "expectedReturnsError" | "expectedReturnsMethod"> = {};
    if (inputs.weights) {
      try {
        const outcomes = SCENARIO_NAMES.map((n) => ({ valuePerShare: value(n), growthRate: scenarioGrowthRate(n, inputs.requiredReturn), probability: inputs.weights![n] }));
        returns = { expectedReturns: expectedReturns(outcomes, p).map((h) => ({ years: h.years, expectedValue: s(h.expectedValue), annualReturn: s(h.annualReturn) })), expectedReturnsMethod: EXPECTED_RETURN_METHOD_VERSION };
      } catch (error) {
        if (!(error instanceof ValuationError)) throw error;
        returns = { expectedReturnsError: error.message };
      }
    }
    price = {
      price: s(p),
      priceDate: inputs.priceDate ?? null,
      marginOfSafety: s(a.marginOfSafety),
      upside: s(a.upside),
      entryPrice: s(a.entryPrice),
      position: a.position,
      impliedReturn: null,
      bearUpside: s(value("bear").dividedBy(p).minus(1)),
      bullUpside: s(value("bull").dividedBy(p).minus(1)),
      downsideToUpside: { downside: s(d.downside), upside: s(d.upside), ratio: d.ratio ? s(d.ratio) : null },
      ...returns,
    };
  }

  return {
    method: "risked_nav",
    currency: inputs.currency,
    scenarios,
    low: scenarios.bear.valuePerShare,
    high: scenarios.bull.valuePerShare,
    weightedValuePerShare: weighted ? s(weighted) : null,
    ordered: true,
    price,
  };
}
