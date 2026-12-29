import { toDecimal, type Decimal } from "@/core/finance";

/** How a rule's figure is typed: 15 for 15%, 100 for $100m, 2 for 2x (a phone's number pad has no % or m). */
const SCALE: Readonly<Record<string, number>> = { ratio: 0.01, money: 1_000_000 };

/** What was typed, in the units Orion stores. Text that is not a number comes back as it was, for the parser to refuse. */
export function typedToStored(typed: string, measure: string | undefined): string {
  const number = typed.replace(/[\s,$%]/g, "").replace(/(?<=\d)[xm]$/i, "");
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(number)) return typed;
  return toDecimal(number).times(SCALE[measure ?? ""] ?? 1).toFixed();
}

/** A stored figure as it would be typed. */
export function storedToTyped(stored: Decimal, measure: string | undefined): string {
  return stored.dividedBy(SCALE[measure ?? ""] ?? 1).toFixed();
}
