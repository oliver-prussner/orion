import { discountEligibleFrom } from "./capital-gains";
import { isAfter, type PlainDate } from "./dates";
import { Decimal, toDecimal } from "./decimal";
import type { Parcel } from "./ledger";
import { checkPolicy, type PolicyLimits, type PolicyPosition, type PolicyRuleResult } from "./policy";

/**
 * What it takes to get back within a limit that is broken (D-184). Pure
 * arithmetic on the investor's own limits, for each company, group or sector
 * that is over:
 *
 * - sell part and put the money into something else you do not hold too much
 *   of: value - limit x total;
 * - sell part and keep the money as cash: more, because limits are shares of
 *   the investments only and the total shrinks with the sale;
 * - sell nothing and add new money elsewhere: value / limit - total.
 *
 * It never says which route to take, or which company in a sector to sell.
 */

export type CashRoute =
  | { readonly status: "works"; readonly amount: Decimal }
  /** Selling only what is over shrinks the total so far that these would be over as well. */
  | { readonly status: "others_go_over"; readonly labels: readonly string[] }
  /** Nothing else is held, or too little for the limit to be met by selling. */
  | { readonly status: "impossible" };

export interface SaleEstimate {
  /** Whole units, rounded up. */
  readonly units: Decimal;
  readonly unitsHeld: Decimal;
  /** Value less cost base of the oldest parcels first, before brokerage on the sale. */
  readonly gain: Decimal;
  /** The part of `gain` from parcels held for more than 12 months that are in profit. */
  readonly discountableGain: Decimal;
  /** The first day every parcel sold would be past 12 months; null when all are already, or none that is not is in profit. */
  readonly allDiscountableFrom: PlainDate | null;
}

export interface LimitRoute {
  readonly rule: PolicyRuleResult["rule"];
  /** The company, "A + B" group or sector that is over, or "Speculative ideas". */
  readonly label: string;
  readonly limitPercent: Decimal;
  readonly actualPercent: Decimal;
  /** The companies that make it up. */
  readonly members: readonly string[];
  /** To sell when the money goes into something else. */
  readonly sellAndReinvest: Decimal;
  readonly sellAndKeepCash: CashRoute;
  /** New money to put elsewhere when nothing is sold. */
  readonly addElsewhere: Decimal;
  /** Share left once every single company is back at its own limit, the money put elsewhere. Null for a single company. */
  readonly percentAfterCompanies: Decimal | null;
  /** For one company held in one account: units and capital gain of `sellAndReinvest`. */
  readonly sale: SaleEstimate | null;
}

const ZERO = toDecimal(0);
const HUNDRED = toDecimal(100);

interface Group {
  readonly label: string;
  readonly value: Decimal;
  readonly ids: readonly string[];
}

function cashRoute(group: Group, groups: readonly Group[], limit: Decimal, total: Decimal): CashRoute {
  const over = groups.filter((g) => g.value.greaterThan(limit.times(total)));
  const rest = over.reduce((s, g) => s.minus(g.value), total);
  const room = toDecimal(1).minus(limit.times(over.length));
  if (!rest.greaterThan(0) || !room.greaterThan(0)) return { status: "impossible" };
  // The new total, once each group that is over sits exactly at the limit of it.
  const totalAfter = rest.dividedBy(room);
  const joining = groups.filter((g) => !over.includes(g) && g.value.greaterThan(limit.times(totalAfter)));
  if (joining.length > 0) return { status: "others_go_over", labels: joining.map((g) => g.label).sort() };
  return { status: "works", amount: group.value.minus(limit.times(totalAfter)) };
}

/** Selling `amount` worth of one holding, oldest parcels first. Null when there is not enough to go on. */
export function estimateSale(amount: Decimal, unitValue: Decimal, parcels: readonly Parcel[], asOf: PlainDate): SaleEstimate | null {
  const held = parcels.reduce((s, p) => s.plus(p.quantity), ZERO);
  if (!unitValue.greaterThan(0) || !held.greaterThan(0) || !amount.greaterThan(0)) return null;
  const units = Decimal.min(held, amount.dividedBy(unitValue).ceil());
  let left = units;
  let gain = ZERO;
  let discountableGain = ZERO;
  let allDiscountableFrom: PlainDate | null = null;
  for (const p of [...parcels].sort((a, b) => a.acquiredOn.localeCompare(b.acquiredOn))) {
    if (!left.greaterThan(0)) break;
    const sold = Decimal.min(left, p.quantity);
    left = left.minus(sold);
    const mine = sold.times(unitValue).minus(p.costBase.times(sold).dividedBy(p.quantity));
    gain = gain.plus(mine);
    if (!mine.greaterThan(0)) continue;
    const from = discountEligibleFrom(p.acquiredOn);
    if (!isAfter(from, asOf)) discountableGain = discountableGain.plus(mine);
    else if (allDiscountableFrom === null || isAfter(from, allDiscountableFrom)) allDiscountableFrom = from;
  }
  return { units, unitsHeld: held, gain, discountableGain, allDiscountableFrom };
}

/** One route per company, group or sector over a limit, in the policy's own order, largest first. */
export function limitRoutes(input: {
  limits: PolicyLimits;
  positions: readonly PolicyPosition[];
  movesTogether?: readonly (readonly string[])[];
  asOf: PlainDate;
  /** Open parcels per security, only for securities held in a single account. */
  parcels: ReadonlyMap<string, readonly Parcel[]>;
  /** Value of one unit today, in the currency of the positions. */
  unitValues: ReadonlyMap<string, Decimal>;
}): LimitRoute[] {
  const { limits, positions, asOf } = input;
  const broken = checkPolicy(limits, positions, input.movesTogether).filter((r) => r.status === "breaks");
  if (broken.length === 0) return [];
  const total = positions.reduce((s, p) => s.plus(p.value), ZERO);

  const byId = new Map<string, { value: Decimal; position: PolicyPosition }>();
  for (const p of positions) byId.set(p.securityId, { value: (byId.get(p.securityId)?.value ?? ZERO).plus(p.value), position: p });
  const group = (label: string, ids: readonly string[]): Group => ({ label, ids, value: ids.reduce((s, id) => s.plus(byId.get(id)!.value), ZERO) });
  const idsWhere = (match: (p: PolicyPosition) => boolean) => [...byId].filter(([, v]) => match(v.position)).map(([id]) => id);
  const labels = (ids: readonly string[]) => ids.map((id) => byId.get(id)!.position.label).sort();

  const companies = idsWhere((p) => !p.fund).map((id) => group(byId.get(id)!.position.label, [id]));
  const groupsOf = (rule: PolicyRuleResult["rule"]): Group[] => {
    switch (rule) {
      case "max_position":
        return companies;
      case "max_moves_together":
        return (input.movesTogether ?? [])
          .map((g) => [...new Set(g)].filter((id) => byId.has(id) && !byId.get(id)!.position.fund))
          .filter((g) => g.length > 1)
          .map((ids) => group(labels(ids).join(" + "), ids));
      case "max_sector":
        return [...new Set(positions.flatMap((p) => (p.sector === null ? [] : [p.sector])))].map((sector) => group(sector, idsWhere((p) => p.sector === sector)));
      case "max_speculative":
        return [group("Speculative ideas", idsWhere((p) => p.speculative === true))];
    }
  };

  // What each company would be worth with every single company back at its own limit.
  const companyCap = limits.maxPositionPercent ? limits.maxPositionPercent.dividedBy(HUNDRED).times(total) : null;
  const capped = (id: string) => {
    const { value, position } = byId.get(id)!;
    return companyCap === null || position.fund ? value : Decimal.min(value, companyCap);
  };
  const companyOver = broken.some((r) => r.rule === "max_position");

  return broken.flatMap((r) => {
    const limit = r.limitPercent.dividedBy(HUNDRED);
    const groups = groupsOf(r.rule);
    return groups
      .filter((g) => g.value.greaterThan(limit.times(total)))
      .sort((a, b) => b.value.comparedTo(a.value) || a.label.localeCompare(b.label))
      .map((g): LimitRoute => {
        const sellAndReinvest = g.value.minus(limit.times(total));
        const id = g.ids[0]!;
        const parcels = r.rule === "max_position" ? input.parcels.get(id) : undefined;
        const unitValue = input.unitValues.get(id);
        return {
          rule: r.rule,
          label: g.label,
          limitPercent: r.limitPercent,
          actualPercent: g.value.dividedBy(total).times(HUNDRED),
          members: labels(g.ids),
          sellAndReinvest,
          sellAndKeepCash: cashRoute(g, groups, limit, total),
          addElsewhere: g.value.dividedBy(limit).minus(total),
          percentAfterCompanies: r.rule === "max_position" || !companyOver ? null : g.ids.reduce((s, x) => s.plus(capped(x)), ZERO).dividedBy(total).times(HUNDRED),
          sale: parcels && unitValue ? estimateSale(sellAndReinvest, unitValue, parcels, asOf) : null,
        };
      });
  });
}
