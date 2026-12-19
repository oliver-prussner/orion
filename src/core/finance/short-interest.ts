import { toDecimal, type Decimal, type DecimalInput } from "./decimal";
import type { Materiality } from "./alert-rules";

/**
 * When a change in a company's reported short position is worth an event
 * (issue #199). Percentages are of shares in issue, as ASIC reports them
 * (12.5 means 12.5%). Pure and deterministic.
 *
 * - First sighting: always recorded, so later changes have a baseline.
 * - Afterwards: recorded when the share moves by 1 percentage point or more
 *   from the last recorded value, or crosses 5% or 10% either way.
 * - Materiality: 10% or more short, or a move of 3 points or more, is
 *   material; 5% or more, or a move of 1 point or more, is notable; else info.
 */
export const SHORT_INTEREST_RULES = {
  movePoints: "1",
  largeMovePoints: "3",
  notablePercent: "5",
  materialPercent: "10",
} as const;

export interface ShortInterestChange {
  readonly materiality: Materiality;
  /** Percentage points since the last recorded value; null on a first sighting. */
  readonly changePoints: Decimal | null;
  readonly direction: "first" | "up" | "down";
}

function level(percent: Decimal): number {
  if (percent.gte(SHORT_INTEREST_RULES.materialPercent)) return 2;
  if (percent.gte(SHORT_INTEREST_RULES.notablePercent)) return 1;
  return 0;
}

export function shortInterestChange(previous: DecimalInput | null, current: DecimalInput): ShortInterestChange | null {
  const now = toDecimal(current);
  if (now.isNegative()) throw new RangeError("A short position cannot be negative.");
  const nowLevel = level(now);
  if (previous === null) {
    return { materiality: nowLevel === 2 ? "material" : nowLevel === 1 ? "notable" : "info", changePoints: null, direction: "first" };
  }
  const before = toDecimal(previous);
  const change = now.minus(before);
  const size = change.abs();
  const crossed = level(before) !== nowLevel;
  if (size.lt(SHORT_INTEREST_RULES.movePoints) && !crossed) return null;
  const materiality: Materiality =
    nowLevel === 2 || size.gte(SHORT_INTEREST_RULES.largeMovePoints) ? "material" : nowLevel === 1 || size.gte(SHORT_INTEREST_RULES.movePoints) ? "notable" : "info";
  return { materiality, changePoints: change, direction: change.isNegative() ? "down" : "up" };
}
