import { compareDates, type PlainDate } from "./dates";
import { toDecimal, type Decimal } from "./decimal";
import type { DatedClose } from "./price-history";

/**
 * Correlation between holdings from stored daily closes (portfolio-level risk,
 * D2). Pure, decimal only. Two holdings that "move together" behave like one
 * bigger position in a fall, which a per-security limit cannot see.
 */

/** Fewest shared daily returns before a correlation is worked out (about three months of trading). */
export const MIN_SHARED_RETURNS = 60;
/** At or above this correlation two holdings count as moving together. */
export const MOVES_TOGETHER = toDecimal("0.8");

export class CorrelationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CorrelationError";
  }
}

/**
 * Simple daily returns keyed by date: close / previous stored close - 1. Closes
 * must be in date order without repeats; a zero previous close gives no return.
 */
export function closeReturns(closes: readonly DatedClose[]): Map<PlainDate, Decimal> {
  const out = new Map<PlainDate, Decimal>();
  for (let i = 1; i < closes.length; i++) {
    const prev = closes[i - 1]!;
    const cur = closes[i]!;
    if (compareDates(prev.date, cur.date) >= 0) throw new CorrelationError("Closes must be in date order without repeats.");
    if (prev.close.isZero()) continue;
    out.set(cur.date, cur.close.dividedBy(prev.close).minus(1));
  }
  return out;
}

/**
 * Pearson correlation of two return series over the dates both have. Null when
 * fewer than `minShared` dates are shared or either series never moves.
 */
export function correlation(a: ReadonlyMap<PlainDate, Decimal>, b: ReadonlyMap<PlainDate, Decimal>, minShared: number = MIN_SHARED_RETURNS): { value: Decimal; shared: number } | null {
  const xs: Decimal[] = [];
  const ys: Decimal[] = [];
  for (const [date, x] of a) {
    const y = b.get(date);
    if (y !== undefined) {
      xs.push(x);
      ys.push(y);
    }
  }
  const n = xs.length;
  if (n < Math.max(2, minShared)) return null;
  const mx = xs.reduce((s, v) => s.plus(v), toDecimal(0)).dividedBy(n);
  const my = ys.reduce((s, v) => s.plus(v), toDecimal(0)).dividedBy(n);
  let sxy = toDecimal(0);
  let sxx = toDecimal(0);
  let syy = toDecimal(0);
  for (let i = 0; i < n; i++) {
    const dx = xs[i]!.minus(mx);
    const dy = ys[i]!.minus(my);
    sxy = sxy.plus(dx.times(dy));
    sxx = sxx.plus(dx.times(dx));
    syy = syy.plus(dy.times(dy));
  }
  if (sxx.isZero() || syy.isZero()) return null;
  const r = sxy.dividedBy(sxx.times(syy).sqrt());
  // Guard against rounding just past +-1.
  const clamped = r.greaterThan(1) ? toDecimal(1) : r.lessThan(-1) ? toDecimal(-1) : r;
  return { value: clamped, shared: n };
}

export interface CorrelationPair {
  readonly a: string;
  readonly b: string;
  readonly value: Decimal;
  readonly shared: number;
}

/** Every pair of series with enough shared returns, highest correlation first (ties by ids). */
export function correlationPairs(series: ReadonlyMap<string, readonly DatedClose[]>, minShared: number = MIN_SHARED_RETURNS): CorrelationPair[] {
  const ids = [...series.keys()].sort();
  const returns = new Map(ids.map((id) => [id, closeReturns(series.get(id)!)]));
  const pairs: CorrelationPair[] = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const c = correlation(returns.get(ids[i]!)!, returns.get(ids[j]!)!, minShared);
      if (c) pairs.push({ a: ids[i]!, b: ids[j]!, value: c.value, shared: c.shared });
    }
  }
  return pairs.sort((x, y) => y.value.comparedTo(x.value) || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
}

/**
 * Groups of holdings linked by a chain of pairs at or above `threshold`
 * (connected groups, so A~B and B~C put A, B and C together). Only groups of two
 * or more; each group sorted, groups sorted by their first id.
 */
export function movesTogetherGroups(pairs: readonly CorrelationPair[], threshold: Decimal = MOVES_TOGETHER): string[][] {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root)!;
    parent.set(x, root);
    return root;
  };
  for (const p of pairs) {
    if (p.value.lessThan(threshold)) continue;
    for (const id of [p.a, p.b]) if (!parent.has(id)) parent.set(id, id);
    const ra = find(p.a);
    const rb = find(p.b);
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
  const groups = new Map<string, string[]>();
  for (const id of parent.keys()) {
    const root = find(id);
    groups.set(root, [...(groups.get(root) ?? []), id]);
  }
  return [...groups.values()].filter((g) => g.length > 1).map((g) => g.sort()).sort((x, y) => x[0]!.localeCompare(y[0]!));
}

/** Mean of the pair correlations: near 1, the holdings mostly rise and fall together; null with no pairs. */
export function averageCorrelation(pairs: readonly CorrelationPair[]): Decimal | null {
  if (pairs.length === 0) return null;
  return pairs.reduce((s, p) => s.plus(p.value), toDecimal(0)).dividedBy(pairs.length);
}
