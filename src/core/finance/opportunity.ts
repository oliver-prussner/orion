import { toDecimal, type Decimal } from "./decimal";

/**
 * Opportunity-cost ranking (Stage C decision quality, issue #194). Pure.
 *
 * A valuation version stores its probability-weighted expected yearly return
 * and downside against the price on the day it was made. Prices move, so both
 * are moved to today's close before ranking: the expected value behind the
 * return stays the same, only the price paid changes.
 */

const ONE = toDecimal(1);
const ZERO = toDecimal(0);

/**
 * Expected yearly return at a new price. The expected value in `years` is
 * oldPrice × (1 + r)^years; at newPrice the yearly return is
 * (1 + r) × (oldPrice / newPrice)^(1 / years) − 1.
 */
export function rebaseYearlyReturn(yearlyReturn: Decimal, years: number, oldPrice: Decimal, newPrice: Decimal): Decimal {
  if (!Number.isInteger(years) || years < 1) throw new RangeError("Years must be a whole number of at least 1.");
  if (!oldPrice.greaterThan(0) || !newPrice.greaterThan(0)) throw new RangeError("Prices must be above zero.");
  if (yearlyReturn.lessThan(-1)) throw new RangeError("A yearly return cannot be below -100%.");
  if (yearlyReturn.equals(-1)) return yearlyReturn;
  return ONE.plus(yearlyReturn).times(oldPrice.dividedBy(newPrice).pow(ONE.dividedBy(years))).minus(ONE);
}

/**
 * Downside (fall to the bear value as a fraction of the price) at a new price.
 * A stored downside of zero only says the bear value was at or above the old
 * price, so a higher new price leaves the downside unknown (null).
 */
export function rebaseDownside(downside: Decimal, oldPrice: Decimal, newPrice: Decimal): Decimal | null {
  if (!oldPrice.greaterThan(0) || !newPrice.greaterThan(0)) throw new RangeError("Prices must be above zero.");
  if (downside.isZero()) return newPrice.lessThanOrEqualTo(oldPrice) ? ZERO : null;
  const bear = oldPrice.times(ONE.minus(downside));
  return bear.lessThan(newPrice) ? newPrice.minus(bear).dividedBy(newPrice) : ZERO;
}

/**
 * The yearly return something else must earn to match keeping a holding, when
 * selling the holding costs `costShare` of its value today (D-202):
 * (1 + r) / (1 - cost)^(1 / years) - 1. It errs on the side of staying put: a
 * sale also settles tax that would otherwise come due later, which is not
 * counted.
 */
export function switchHurdle(expectedReturn: Decimal, costShare: Decimal, years: number): Decimal {
  if (!Number.isInteger(years) || years < 1) throw new RangeError("Years must be a whole number of at least 1.");
  if (costShare.greaterThanOrEqualTo(1)) throw new RangeError("A sale cannot cost all of its value.");
  // A sale at a loss can lower tax; that is no reason to accept less from what comes next.
  const kept = ONE.minus(costShare.isNegative() ? ZERO : costShare);
  return ONE.plus(expectedReturn).dividedBy(kept.pow(ONE.dividedBy(years))).minus(ONE);
}

export interface OpportunityCandidate {
  readonly securityId: string;
  readonly label: string;
  readonly held: boolean;
  /** Expected yearly return as a fraction, or null when unranked. */
  readonly expectedReturn: Decimal | null;
  /** Downside as a fraction, or null when not known. */
  readonly downside: Decimal | null;
  /** Why there is no expected return (shown for unranked entries). */
  readonly unrankedReason?: string;
  /** Opportunity score out of 100 after the hard rules (D-041), when one has been run; ranks ahead of expected return. */
  readonly opportunityScore?: Decimal | null;
}

export interface RankedOpportunity extends OpportunityCandidate {
  readonly rank: number;
  readonly expectedReturn: Decimal;
  /** Meets the investment policy's required return; null when no required return is set. */
  readonly meetsRequired: boolean | null;
  /**
   * For a holding: labels of other ranked securities with a higher expected
   * return and a downside no larger (both known), so the holding is worse on
   * both counts.
   */
  readonly betterAlternatives: readonly string[];
}

export interface OpportunityRanking {
  readonly ranked: readonly RankedOpportunity[];
  readonly unranked: readonly (OpportunityCandidate & { readonly unrankedReason: string })[];
}

/**
 * Ranks candidates with an expected return: those with an opportunity score
 * first, highest score first (intelligence design Phase 1, D-041); then by
 * expected yearly return, highest first; ties go to the smaller known
 * downside, then the label. The "better on both counts" check stays on
 * expected return and downside. Required return is a percentage (e.g. 10 for
 * 10% a year).
 */
export function rankOpportunities(candidates: readonly OpportunityCandidate[], requiredReturnPercent: Decimal | null = null): OpportunityRanking {
  const known = candidates.filter((c): c is OpportunityCandidate & { expectedReturn: Decimal } => c.expectedReturn !== null);
  const sorted = [...known].sort(
    (a, b) =>
      (a.opportunityScore && b.opportunityScore ? b.opportunityScore.comparedTo(a.opportunityScore) : a.opportunityScore ? -1 : b.opportunityScore ? 1 : 0) ||
      b.expectedReturn.comparedTo(a.expectedReturn) ||
      (a.downside && b.downside ? a.downside.comparedTo(b.downside) : a.downside ? -1 : b.downside ? 1 : 0) ||
      a.label.localeCompare(b.label),
  );
  const required = requiredReturnPercent === null ? null : requiredReturnPercent.dividedBy(100);
  const ranked = sorted.map((c, i) => ({
    ...c,
    rank: i + 1,
    meetsRequired: required === null ? null : c.expectedReturn.greaterThanOrEqualTo(required),
    betterAlternatives:
      c.held && c.downside !== null
        ? sorted
            .filter((o) => o.securityId !== c.securityId && o.downside !== null && o.expectedReturn.greaterThan(c.expectedReturn) && o.downside.lessThanOrEqualTo(c.downside!))
            .map((o) => o.label)
        : [],
  }));
  const unranked = candidates
    .filter((c) => c.expectedReturn === null)
    .map((c) => ({ ...c, unrankedReason: c.unrankedReason ?? "No expected return." }))
    .sort((a, b) => Number(b.held) - Number(a.held) || a.label.localeCompare(b.label));
  return { ranked, unranked };
}
