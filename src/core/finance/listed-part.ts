import { toDecimal, type Decimal } from "./decimal";
import type { StandardLineCode } from "./statement-lines";

/** Below this, other owners hold enough to change what a share is worth. */
const NEARLY_ALL = "0.95";

/**
 * The part of a business its ordinary shareholders own, by book value (D-160):
 *
 *   equity / (equity + minority interests and redeemable preferred shares)
 *
 * Cash flow in the accounts is the whole business's, while the share count is
 * the listed shares' alone. Founders of a US company often hold their part
 * outside the listed shares, and then the two must not be compared directly.
 * One when others hold under a twentieth, or when equity is not above zero.
 */
export function listedPart(lines: Readonly<Partial<Record<StandardLineCode, Decimal>>>): Decimal {
  const { shareholders_equity: equity, other_equity_claims: others } = lines;
  if (!equity?.greaterThan(0) || !others?.greaterThan(0)) return toDecimal(1);
  const part = equity.dividedBy(equity.plus(others));
  return part.lessThan(NEARLY_ALL) ? part : toDecimal(1);
}
