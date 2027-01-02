import { toDecimal, type Decimal } from "./decimal";
import { PolicyError, validLimit, type PolicyLimits, type PolicyPosition, type PolicyRuleResult } from "./policy";

/**
 * How much of one investment can be added before it goes over a limit (D-200).
 * Pure arithmetic on the investor's own limits. The money is taken to be new:
 * limits are shares of the investments only, so the total grows with the
 * purchase, and the most that fits is (limit x total - already there) / (1 - limit).
 */

export interface RuleRoom {
  readonly rule: PolicyRuleResult["rule"];
  /** What the limit is measured on: the company, its group, its sector, or "Speculative ideas". */
  readonly label: string;
  readonly limitPercent: Decimal;
  /** Share now, before buying; zero when nothing is held yet. */
  readonly nowPercent: Decimal;
  /** The most that can be added within this limit; zero when it is already at or over it. */
  readonly room: Decimal;
  /** Holdings whose sector or risk is not recorded, so they may belong under this limit too: the true room can be smaller. */
  readonly notCounted: readonly string[];
}

export interface BuyingRoom {
  /** The smallest room of the limits that apply; null when none applies. */
  readonly most: Decimal | null;
  /** Each limit this purchase counts towards, tightest first. */
  readonly rules: readonly RuleRoom[];
  /** Limits that cannot be worked out because the sector or risk tier is not recorded. */
  readonly unknown: readonly PolicyRuleResult["rule"][];
  /** True when nothing is held yet: any first purchase is the whole portfolio, so no limit can hold. */
  readonly firstPurchase: boolean;
}

const ZERO = toDecimal(0);
const HUNDRED = toDecimal(100);

export function buyingRoom(
  positions: readonly PolicyPosition[],
  candidate: Omit<PolicyPosition, "value">,
  limits: PolicyLimits,
  /** Groups of securities whose prices move together, the candidate included. */
  movesTogether: readonly (readonly string[])[] = [],
): BuyingRoom {
  for (const l of [limits.maxPositionPercent, limits.maxSectorPercent, limits.maxSpeculativePercent]) {
    if (!validLimit(l)) throw new PolicyError("A limit must be above 0 and at most 100 percent.");
  }
  const sum = (match: (p: PolicyPosition) => boolean) => positions.filter(match).reduce((s, p) => s.plus(p.value), ZERO);
  const total = sum(() => true);
  const rules: RuleRoom[] = [];
  const unknown: PolicyRuleResult["rule"][] = [];
  const add = (rule: RuleRoom["rule"], label: string, limitPercent: Decimal, there: Decimal, notCounted: readonly string[] = []) => {
    // At 100% nothing can go over.
    if (limitPercent.greaterThanOrEqualTo(HUNDRED)) return;
    const limit = limitPercent.dividedBy(HUNDRED);
    const room = limit.times(total).minus(there).dividedBy(toDecimal(1).minus(limit));
    rules.push({ rule, label, limitPercent, nowPercent: total.isZero() ? ZERO : there.dividedBy(total).times(HUNDRED), room: room.isNegative() ? ZERO : room, notCounted });
  };
  const names = (match: (p: PolicyPosition) => boolean) => [...new Set(positions.filter((p) => !p.fund && p.securityId !== candidate.securityId && match(p)).map((p) => p.label))].sort();

  if (limits.maxPositionPercent && !candidate.fund) {
    add("max_position", candidate.label, limits.maxPositionPercent, sum((p) => p.securityId === candidate.securityId));
    const labels = new Map(positions.filter((p) => !p.fund).map((p) => [p.securityId, p.label]));
    for (const group of movesTogether) {
      const others = group.filter((id) => id !== candidate.securityId && labels.has(id));
      if (!group.includes(candidate.securityId) || others.length === 0) continue;
      const members = new Set([...others, candidate.securityId]);
      const label = [candidate.label, ...others.map((id) => labels.get(id)!)].sort().join(" + ");
      add("max_moves_together", label, limits.maxPositionPercent, sum((p) => !p.fund && members.has(p.securityId)));
    }
  }
  if (limits.maxSectorPercent) {
    if (candidate.sector !== null) add("max_sector", candidate.sector, limits.maxSectorPercent, sum((p) => p.sector === candidate.sector), names((p) => p.sector === null));
    else if (!candidate.fund) unknown.push("max_sector");
  }
  if (limits.maxSpeculativePercent) {
    if (candidate.speculative === true) add("max_speculative", "Speculative ideas", limits.maxSpeculativePercent, sum((p) => p.speculative === true), names((p) => p.speculative === null));
    else if (candidate.speculative === null && !candidate.fund) unknown.push("max_speculative");
  }
  rules.sort((a, b) => a.room.comparedTo(b.room));
  return { most: rules[0]?.room ?? null, rules, unknown, firstPurchase: total.isZero() };
}
