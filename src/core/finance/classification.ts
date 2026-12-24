import { toDecimal, type Decimal } from "./decimal";

/**
 * Weighted classifications (issue #240, idea from Portfolio Performance's
 * taxonomies, idea only): a holding can be split across a classification's
 * categories by weight (a miner 60% gold and 40% copper, an ETF by region),
 * and each category can have a target share. Pure; values are already in one
 * currency. Weights of one holding add up to at most 1; whatever is left is
 * "not classified".
 */

export const NOT_CLASSIFIED = "Not classified";

export class ClassificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClassificationError";
  }
}

export interface ClassifiedRow {
  readonly key: string;
  readonly value: Decimal;
  /** Share of the total, 0 to 1. */
  readonly weight: Decimal;
  /** Target share, 0 to 1, when one is set. */
  readonly target: Decimal | null;
  /** weight minus target: positive is over target. */
  readonly gap: Decimal | null;
}

const ZERO = toDecimal(0);

/**
 * Splits each holding's value across categories. `splits` maps a security id to
 * its category weights; `categories` lists the classification's categories in
 * display order with their targets. Categories with no value still show (with
 * their target and the whole target as the gap).
 */
export function classifiedAllocation(
  holdings: readonly { readonly securityId: string; readonly value: Decimal }[],
  splits: ReadonlyMap<string, readonly { readonly category: string; readonly weight: Decimal }[]>,
  categories: readonly { readonly name: string; readonly target: Decimal | null }[],
): ClassifiedRow[] {
  const known = new Set(categories.map((c) => c.name));
  const sums = new Map<string, Decimal>(categories.map((c) => [c.name, ZERO]));
  let total = ZERO;
  for (const h of holdings) {
    if (h.value.isNegative()) throw new RangeError("a holding value cannot be negative");
    total = total.plus(h.value);
    const parts = splits.get(h.securityId) ?? [];
    let used = ZERO;
    for (const p of parts) {
      if (!known.has(p.category)) throw new ClassificationError(`Unknown category ${p.category}.`);
      if (p.weight.isNegative() || p.weight.greaterThan(1)) throw new ClassificationError("A weight must be between 0% and 100%.");
      used = used.plus(p.weight);
      sums.set(p.category, sums.get(p.category)!.plus(h.value.times(p.weight)));
    }
    if (used.greaterThan(1)) throw new ClassificationError("A holding's weights add up to more than 100%.");
    if (used.lessThan(1)) sums.set(NOT_CLASSIFIED, (sums.get(NOT_CLASSIFIED) ?? ZERO).plus(h.value.times(toDecimal(1).minus(used))));
  }
  const share = (v: Decimal) => (total.isZero() ? ZERO : v.div(total));
  const rows: ClassifiedRow[] = categories.map((c) => {
    const weight = share(sums.get(c.name)!);
    return { key: c.name, value: sums.get(c.name)!, weight, target: c.target, gap: c.target ? weight.minus(c.target) : null };
  });
  const rest = sums.get(NOT_CLASSIFIED);
  if (rest && !rest.isZero()) rows.push({ key: NOT_CLASSIFIED, value: rest, weight: share(rest), target: null, gap: null });
  return rows;
}
