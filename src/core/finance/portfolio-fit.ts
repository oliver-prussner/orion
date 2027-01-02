import { concentration, type Concentration } from "./allocation";
import { toDecimal, type Decimal } from "./decimal";
import { checkPolicy, PolicyError, type PolicyLimits, type PolicyPosition, type PolicyRuleResult } from "./policy";

/**
 * Portfolio fit: "what if I add this" (Stage C decision quality, issue #190).
 * Pure. Positions and the amount must be in one currency. Expected returns are
 * yearly fractions (0.12 = 12%) and optional: where they are missing the
 * comparison says so instead of guessing.
 */

export interface FitPosition extends PolicyPosition {
  readonly country: string;
  readonly currency: string;
  /** Probability-weighted expected yearly return, when recorded. */
  readonly expectedReturn: Decimal | null;
}

export interface FitCandidate extends Omit<FitPosition, "value"> {
  /** Amount to add (a new position or a top-up). */
  readonly amount: Decimal;
}

export interface Exposure {
  readonly key: string;
  /** Percent of the portfolio before and after. */
  readonly before: Decimal;
  readonly after: Decimal;
}

export interface FitResult {
  /** The candidate's weight before (zero when new) and after, percent. */
  readonly weight: Exposure;
  /** Sector (null when the candidate has none recorded), country and currency of the candidate. */
  readonly sector: Exposure | null;
  readonly country: Exposure;
  readonly currency: Exposure;
  readonly concentrationBefore: Concentration | null;
  readonly concentrationAfter: Concentration;
  readonly policyBefore: readonly PolicyRuleResult[];
  readonly policyAfter: readonly PolicyRuleResult[];
  /** Rules that hold or are unknown now and break after the purchase. */
  readonly newlyBroken: readonly PolicyRuleResult["rule"][];
  readonly returns: ReturnComparison;
}

export type ReturnComparison =
  | { readonly status: "unknown_candidate" }
  | {
      readonly status: "compared";
      readonly candidate: Decimal;
      /** Value-weighted expected return of the holdings that have one, and their share of the portfolio (percent). */
      readonly holdings: Decimal | null;
      readonly coveredPercent: Decimal;
      /** Holdings with a lower expected return than the candidate, lowest first. */
      readonly worseHoldings: readonly { label: string; expectedReturn: Decimal }[];
      /** Against the policy's required return, when one is set: true when the candidate meets it. */
      readonly meetsRequired: boolean | null;
    };

const ZERO = toDecimal(0);
const HUNDRED = toDecimal(100);

function share(positions: readonly { value: Decimal }[], total: Decimal, match: (p: { value: Decimal }) => boolean): Decimal {
  if (total.isZero()) return ZERO;
  return positions.filter(match).reduce((s, p) => s.plus(p.value), ZERO).dividedBy(total).times(HUNDRED);
}

export function portfolioFit(
  positions: readonly FitPosition[],
  candidate: FitCandidate,
  limits: PolicyLimits,
  requiredReturnPercent: Decimal | null = null,
  /** Groups of securities that move together, among what is held now and with the candidate added. Left out, that limit is not checked. */
  movesTogether?: { readonly before: readonly (readonly string[])[]; readonly after: readonly (readonly string[])[] },
): FitResult {
  if (!candidate.amount.greaterThan(0)) throw new PolicyError("The amount to add must be above zero.");
  const added: FitPosition = { ...candidate, value: candidate.amount };
  const after = [...positions, added];
  const totalBefore = positions.reduce((s, p) => s.plus(p.value), ZERO);
  const totalAfter = totalBefore.plus(candidate.amount);

  const exposure = (key: string, match: (p: FitPosition) => boolean): Exposure => ({
    key,
    before: share(positions, totalBefore, (p) => match(p as FitPosition)),
    after: share(after, totalAfter, (p) => match(p as FitPosition)),
  });

  const bySecurity = (list: readonly FitPosition[]) => {
    const sums = new Map<string, Decimal>();
    for (const p of list) sums.set(p.securityId, (sums.get(p.securityId) ?? ZERO).plus(p.value));
    return [...sums.values()];
  };

  const policyBefore = checkPolicy(limits, positions, movesTogether?.before);
  const policyAfter = checkPolicy(limits, after, movesTogether?.after);
  const brokenBefore = new Set(policyBefore.filter((r) => r.status === "breaks").map((r) => r.rule));
  const newlyBroken = policyAfter.filter((r) => r.status === "breaks" && !brokenBefore.has(r.rule)).map((r) => r.rule);

  return {
    weight: exposure(candidate.label, (p) => p.securityId === candidate.securityId),
    sector: candidate.sector === null ? null : exposure(candidate.sector, (p) => p.sector === candidate.sector),
    country: exposure(candidate.country, (p) => p.country === candidate.country),
    currency: exposure(candidate.currency, (p) => p.currency === candidate.currency),
    concentrationBefore: concentration(bySecurity(positions)),
    concentrationAfter: concentration(bySecurity(after))!,
    policyBefore,
    policyAfter,
    newlyBroken,
    returns: compareReturns(positions, candidate, requiredReturnPercent),
  };
}

function compareReturns(positions: readonly FitPosition[], candidate: FitCandidate, requiredReturnPercent: Decimal | null): ReturnComparison {
  if (candidate.expectedReturn === null) return { status: "unknown_candidate" };
  const total = positions.reduce((s, p) => s.plus(p.value), ZERO);
  const known = positions.filter((p) => p.expectedReturn !== null && p.securityId !== candidate.securityId);
  const knownValue = known.reduce((s, p) => s.plus(p.value), ZERO);
  const weighted = knownValue.isZero() ? null : known.reduce((s, p) => s.plus(p.value.times(p.expectedReturn!)), ZERO).dividedBy(knownValue);
  const worse = new Map<string, Decimal>();
  for (const p of known) if (p.expectedReturn!.lessThan(candidate.expectedReturn)) worse.set(p.label, p.expectedReturn!);
  return {
    status: "compared",
    candidate: candidate.expectedReturn,
    holdings: weighted,
    coveredPercent: total.isZero() ? ZERO : knownValue.dividedBy(total).times(HUNDRED),
    worseHoldings: [...worse].map(([label, expectedReturn]) => ({ label, expectedReturn })).sort((a, b) => a.expectedReturn.comparedTo(b.expectedReturn) || a.label.localeCompare(b.label)),
    meetsRequired: requiredReturnPercent === null ? null : candidate.expectedReturn.times(HUNDRED).greaterThanOrEqualTo(requiredReturnPercent),
  };
}
