import { toDecimal, type Decimal } from "./decimal";

/**
 * Allocation and concentration (roadmap B5, issue #37). Pure functions over
 * holding values that are already in one currency (the account's base).
 * Negative values are not holdings and are rejected.
 */

const ZERO = toDecimal(0);
const ONE = toDecimal(1);

export interface AllocationRow {
  key: string;
  value: Decimal;
  /** Share of the total, 0 to 1. Zero when the total is zero. */
  weight: Decimal;
}

/** Sums values by key; largest first, ties by key. */
export function allocationBy<T extends { value: Decimal }>(items: readonly T[], key: (item: T) => string): AllocationRow[] {
  let total = ZERO;
  const sums = new Map<string, Decimal>();
  for (const item of items) {
    if (item.value.isNegative()) throw new RangeError("a holding value cannot be negative");
    total = total.plus(item.value);
    const k = key(item);
    sums.set(k, (sums.get(k) ?? ZERO).plus(item.value));
  }
  return [...sums]
    .map(([k, value]) => ({ key: k, value, weight: total.isZero() ? ZERO : value.div(total) }))
    .sort((a, b) => b.value.comparedTo(a.value) || a.key.localeCompare(b.key));
}

export interface Concentration {
  holdings: number;
  /** Weight of the largest holding. */
  largest: Decimal;
  /** Combined weight of the five largest holdings (all of them when fewer). */
  topFive: Decimal;
  /** Herfindahl-Hirschman index: the sum of squared weights, from 1/n (equal) to 1 (one holding). */
  hhi: Decimal;
  /** 1 / HHI: how many equal-sized holdings would give the same concentration. */
  effectiveHoldings: Decimal;
}

/** Concentration of a set of holding values. Null when there is nothing with a value. */
export function concentration(values: readonly Decimal[]): Concentration | null {
  if (values.some((v) => v.isNegative())) throw new RangeError("a holding value cannot be negative");
  const positive = values.filter((v) => v.greaterThan(0)).sort((a, b) => b.comparedTo(a));
  const total = positive.reduce((s, v) => s.plus(v), ZERO);
  if (total.isZero()) return null;
  const weights = positive.map((v) => v.div(total));
  const hhi = weights.reduce((s, w) => s.plus(w.times(w)), ZERO);
  return {
    holdings: weights.length,
    largest: weights[0]!,
    topFive: weights.slice(0, 5).reduce((s, w) => s.plus(w), ZERO),
    hhi,
    effectiveHoldings: ONE.div(hhi),
  };
}
