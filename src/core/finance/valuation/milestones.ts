import { toDecimal, type Decimal, type DecimalInput } from "../decimal";
import { ValuationError } from "./errors";
import type { ExplorerAsset } from "./explorer";

/**
 * Milestone-risked value (risk-adjusted NPV) for drug developers and other
 * companies whose value depends on passing a sequence of gates (issue #198,
 * review I6: methods by company type). Pure.
 *
 * Each phase costs money and passes with a probability. A phase's cost is
 * only spent if every earlier phase passed, so it is weighted by the chance of
 * reaching it; the value at launch is weighted by the chance of passing every
 * phase. Both are discounted to today:
 *   rNPV = P(launch) × V / (1 + r)^T − Σ P(reach i) × C_i / (1 + r)^t_i.
 * Every input is ollie's judgement or a reported figure, entered with its
 * source elsewhere. Amounts are whole currency units in one currency.
 */

const ZERO = toDecimal(0);
const ONE = toDecimal(1);

export interface MilestonePhase {
  readonly name: string;
  /** Cost to run the phase, for the company's share, in money of the year it is spent. */
  readonly cost: DecimalInput;
  /** Years from today when the cost is spent (0 = now). */
  readonly yearsFromNow: number;
  /** Chance the phase passes, from 0 to 1. */
  readonly probabilityOfSuccess: DecimalInput;
}

export interface MilestoneAsset {
  readonly name: string;
  /** Phases still to pass, in order. */
  readonly phases: readonly MilestonePhase[];
  /** Value at launch of the commercial cash flows (their NPV at the launch date), for the company's share. */
  readonly valueAtLaunch: DecimalInput;
  /** Years from today to launch; not before the last phase. */
  readonly yearsToLaunch: number;
  /** Discount rate a year, as a fraction (0.12 = 12%). */
  readonly discountRate: DecimalInput;
}

export interface RiskedPhase {
  readonly name: string;
  /** Chance of reaching the phase (every earlier phase passed). */
  readonly probabilityReached: Decimal;
  readonly presentCost: Decimal;
  readonly riskedCost: Decimal;
}

export interface MilestoneValue {
  readonly phases: readonly RiskedPhase[];
  readonly probabilityOfLaunch: Decimal;
  /** Launch value discounted to today, before risk. */
  readonly presentLaunchValue: Decimal;
  /** Value if every phase passes: present launch value less every phase's present cost. */
  readonly unriskedValue: Decimal;
  /** The risk-adjusted NPV. */
  readonly riskedValue: Decimal;
}

function years(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0 || value > 50) throw new ValuationError(`${label} must be from 0 to 50 years.`);
  return value;
}

export function milestoneRiskedValue(asset: MilestoneAsset): MilestoneValue {
  if (asset.name.trim().length === 0) throw new ValuationError("Every asset needs a name.");
  const rate = toDecimal(asset.discountRate);
  if (rate.lessThanOrEqualTo(-1) || rate.greaterThan(1)) throw new ValuationError("The discount rate must be above -100% and at most 100%.");
  const factor = (t: number) => ONE.plus(rate).pow(t);
  const launchYears = years(asset.yearsToLaunch, "Years to launch");

  let reached = ONE;
  let lastYear = 0;
  const phases = asset.phases.map((p): RiskedPhase => {
    if (p.name.trim().length === 0) throw new ValuationError(`Every phase of ${asset.name} needs a name.`);
    const t = years(p.yearsFromNow, `Years until ${p.name}`);
    if (t < lastYear) throw new ValuationError(`${asset.name}: phases must be in time order.`);
    lastYear = t;
    const cost = toDecimal(p.cost);
    if (cost.isNegative()) throw new ValuationError(`The cost of ${p.name} cannot be negative.`);
    const probability = toDecimal(p.probabilityOfSuccess);
    if (probability.isNegative() || probability.greaterThan(ONE)) throw new ValuationError(`The chance ${p.name} passes must be from 0% to 100%.`);
    const presentCost = cost.dividedBy(factor(t));
    const out = { name: p.name, probabilityReached: reached, presentCost, riskedCost: presentCost.times(reached) };
    reached = reached.times(probability);
    return out;
  });
  if (launchYears < lastYear) throw new ValuationError(`${asset.name}: launch cannot come before the last phase.`);

  const presentLaunchValue = toDecimal(asset.valueAtLaunch).dividedBy(factor(launchYears));
  const presentCosts = phases.reduce((s, p) => s.plus(p.presentCost), ZERO);
  const riskedCosts = phases.reduce((s, p) => s.plus(p.riskedCost), ZERO);
  return {
    phases,
    probabilityOfLaunch: reached,
    presentLaunchValue,
    unriskedValue: presentLaunchValue.minus(presentCosts),
    riskedValue: presentLaunchValue.times(reached).minus(riskedCosts),
  };
}

/**
 * The asset as a project in a risked net asset value, so a drug developer is
 * valued with the same sum as an explorer. The value if developed is the
 * unrisked value (every phase passes and every cost is spent), so the bull
 * case is exact, and the chance is the rNPV as a share of it, so the base case
 * (value × chance) is exactly the rNPV. That chance is above the chance of
 * launch, because a failed project stops spending; show both. The bear case
 * (every project fails) counts the project at nothing and leaves out costs
 * already sunk before a failure. When the rNPV is negative or above the
 * unrisked value (costs too large for the launch value), the project counts at
 * its rNPV with certainty.
 */
export function milestoneAsExplorerAsset(name: string, value: MilestoneValue): ExplorerAsset {
  const { riskedValue: risked, unriskedValue: unrisked } = value;
  if (unrisked.greaterThan(0) && !risked.isNegative() && risked.lessThanOrEqualTo(unrisked)) {
    return { name, unriskedValue: unrisked, probability: risked.dividedBy(unrisked) };
  }
  return { name, unriskedValue: risked, probability: ONE };
}
