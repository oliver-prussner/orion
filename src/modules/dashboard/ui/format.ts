import type { Decimal } from "@/core/finance";

export { groupDigits as grouped, signedPercent as percent } from "@/core/finance";

/** Text colour class for a gain or loss. */
export function tone(value: Decimal): string {
  if (value.isZero()) return "";
  return value.isNegative() ? "text-negative" : "text-positive";
}
