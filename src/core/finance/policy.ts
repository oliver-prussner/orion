import { toDecimal, type Decimal } from "./decimal";

/**
 * Investment policy checks (Stage C decision quality, issue #189). Pure.
 * Limits are percentages of the portfolio's priced value (0-100). A limit left
 * empty is not checked. Values must already be in one currency.
 */

export interface PolicyLimits {
  /** Largest share any one security may have. */
  readonly maxPositionPercent: Decimal | null;
  /** Largest share any one sector may have. */
  readonly maxSectorPercent: Decimal | null;
  /** Largest combined share of speculative ideas. */
  readonly maxSpeculativePercent: Decimal | null;
}

export interface PolicyPosition {
  readonly securityId: string;
  /** Label shown in results, e.g. the ticker. */
  readonly label: string;
  readonly value: Decimal;
  /** Null when no sector is recorded. */
  readonly sector: string | null;
  /** True or false once a risk tier is recorded; null when unknown. */
  readonly speculative: boolean | null;
  /**
   * An ETF or other fund: already spread over many companies, so the single-company limit does not apply,
   * and a missing sector or risk tier is not a gap. One that is recorded still counts. */
  readonly fund?: boolean;
}

export type PolicyRuleStatus = "holds" | "breaks" | "unknown";

export interface PolicyRuleResult {
  readonly rule: "max_position" | "max_moves_together" | "max_sector" | "max_speculative";
  readonly status: PolicyRuleStatus;
  /** The limit, as a percentage. */
  readonly limitPercent: Decimal;
  /** The largest (or combined) share found, as a percentage; null when unknown. */
  readonly actualPercent: Decimal | null;
  /** What breaks the rule (tickers, "A + B" groups or sectors), or what is missing for an unknown result. */
  readonly offenders: readonly string[];
}

const ZERO = toDecimal(0);
const HUNDRED = toDecimal(100);

export class PolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PolicyError";
  }
}

/** Checks a percentage limit: 0 < limit <= 100. */
export function validLimit(value: Decimal | null): boolean {
  return value === null || (value.greaterThan(0) && value.lessThanOrEqualTo(100));
}

function percentOf(part: Decimal, total: Decimal): Decimal {
  return part.dividedBy(total).times(HUNDRED);
}

function sums(positions: readonly PolicyPosition[], key: (p: PolicyPosition) => string): Map<string, Decimal> {
  const out = new Map<string, Decimal>();
  for (const p of positions) out.set(key(p), (out.get(key(p)) ?? ZERO).plus(p.value));
  return out;
}

/**
 * Checks positions against the policy's limits. A security held in several
 * accounts counts once (values added). Returns one result per limit that is set;
 * an empty or zero-value portfolio gives no results.
 *
 * `movesTogether`, when given, lists groups of securities whose prices have
 * moved closely together (see `movesTogetherGroups`). Each group is then also
 * held to the single-company limit as if it were one position, because in a
 * fall it behaves like one. Funds are left out of the groups.
 */
export function checkPolicy(limits: PolicyLimits, positions: readonly PolicyPosition[], movesTogether?: readonly (readonly string[])[]): PolicyRuleResult[] {
  for (const l of [limits.maxPositionPercent, limits.maxSectorPercent, limits.maxSpeculativePercent]) {
    if (!validLimit(l)) throw new PolicyError("A limit must be above 0 and at most 100 percent.");
  }
  if (positions.some((p) => p.value.isNegative())) throw new PolicyError("A position value cannot be negative.");
  const total = positions.reduce((s, p) => s.plus(p.value), ZERO);
  if (total.isZero()) return [];
  const results: PolicyRuleResult[] = [];

  if (limits.maxPositionPercent) {
    const limit = limits.maxPositionPercent;
    const labels = new Map(positions.map((p) => [p.securityId, p.label]));
    const bySecurity = [...sums(positions.filter((p) => !p.fund), (p) => p.securityId)].map(([id, v]) => ({ label: labels.get(id)!, percent: percentOf(v, total) }));
    const largest = bySecurity.reduce((m, x) => (x.percent.greaterThan(m) ? x.percent : m), ZERO);
    const over = bySecurity.filter((x) => x.percent.greaterThan(limit)).map((x) => x.label).sort();
    results.push({ rule: "max_position", status: over.length ? "breaks" : "holds", limitPercent: limit, actualPercent: largest, offenders: over });
  }

  if (limits.maxPositionPercent && movesTogether) {
    const limit = limits.maxPositionPercent;
    const bySecurity = sums(positions.filter((p) => !p.fund), (p) => p.securityId);
    const labels = new Map(positions.map((p) => [p.securityId, p.label]));
    const groups = movesTogether
      .map((g) => [...new Set(g)].filter((id) => bySecurity.has(id)))
      .filter((g) => g.length > 1)
      .map((g) => ({
        label: g.map((id) => labels.get(id)!).sort().join(" + "),
        percent: percentOf(g.reduce((s, id) => s.plus(bySecurity.get(id)!), ZERO), total),
      }));
    const largest = groups.reduce((m, x) => (x.percent.greaterThan(m) ? x.percent : m), ZERO);
    const over = groups.filter((x) => x.percent.greaterThan(limit)).map((x) => x.label).sort();
    results.push({ rule: "max_moves_together", status: over.length ? "breaks" : "holds", limitPercent: limit, actualPercent: largest, offenders: over });
  }

  if (limits.maxSectorPercent) {
    const limit = limits.maxSectorPercent;
    const known = positions.filter((p) => p.sector !== null);
    const missing = [...new Set(positions.filter((p) => p.sector === null && !p.fund).map((p) => p.label))].sort();
    const bySector = [...sums(known, (p) => p.sector!)].map(([sector, v]) => ({ sector, percent: percentOf(v, total) }));
    const largest = bySector.reduce((m, x) => (x.percent.greaterThan(m) ? x.percent : m), ZERO);
    const over = bySector.filter((x) => x.percent.greaterThan(limit)).map((x) => x.sector).sort();
    // A known breach stands even with gaps; without one, gaps make the answer unknown.
    const status: PolicyRuleStatus = over.length ? "breaks" : missing.length ? "unknown" : "holds";
    results.push({ rule: "max_sector", status, limitPercent: limit, actualPercent: largest, offenders: over.length ? over : missing });
  }

  if (limits.maxSpeculativePercent) {
    const limit = limits.maxSpeculativePercent;
    const speculative = positions.filter((p) => p.speculative === true).reduce((s, p) => s.plus(p.value), ZERO);
    const share = percentOf(speculative, total);
    const missing = [...new Set(positions.filter((p) => p.speculative === null && !p.fund).map((p) => p.label))].sort();
    const status: PolicyRuleStatus = share.greaterThan(limit) ? "breaks" : missing.length ? "unknown" : "holds";
    results.push({
      rule: "max_speculative",
      status,
      limitPercent: limit,
      actualPercent: status === "unknown" ? null : share,
      offenders: status === "breaks" ? [...new Set(positions.filter((p) => p.speculative).map((p) => p.label))].sort() : missing,
    });
  }
  return results;
}

/** How a rule stands, for display (issue #236): over, close to the limit, within it, or unknown. */
export type PolicyRuleLevel = "over" | "near" | "within" | "unknown";

/** A rule counts as close to its limit within this many percentage points of it. */
export const NEAR_LIMIT_POINTS = toDecimal(2);

/**
 * The display level of a checked rule. A rule that holds but whose largest share
 * is within `nearPoints` percentage points of the limit is "near", so a breach
 * is seen coming. The idea of named portfolio rules with a pass or fail state
 * comes from Ghostfolio's X-ray (AGPL-3.0; idea only, see docs/PRIOR_ART.md).
 */
export function policyRuleLevel(result: PolicyRuleResult, nearPoints: Decimal = NEAR_LIMIT_POINTS): PolicyRuleLevel {
  if (nearPoints.isNegative()) throw new PolicyError("The margin for 'close to the limit' cannot be negative.");
  if (result.status === "breaks") return "over";
  if (result.status === "unknown") return "unknown";
  return result.actualPercent !== null && result.actualPercent.greaterThanOrEqualTo(result.limitPercent.minus(nearPoints)) ? "near" : "within";
}
