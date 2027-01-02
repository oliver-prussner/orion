import { groupDigits, priceText, toDecimal, type Decimal } from "@/core/finance";

type Figure = string | { toString(): string };

/** A value or price per share: "$17.31", "US$0.067". Under one dollar it keeps three decimals, because explorers trade there. */
export function shareText(value: Figure, currency: string): string {
  const d = toDecimal(String(value));
  if (d.isZero() || d.abs().greaterThanOrEqualTo(1)) return priceText(d, currency);
  return `${d.isNegative() ? "\u2212" : ""}${priceText(toDecimal(0), currency).replace("0.00", d.abs().toFixed(3))}`;
}

/** A fraction as a percentage: "0.105" -> "10.5%". */
export const percent = (value: Figure | null | undefined, places = 1) => (value == null ? "not known" : `${toDecimal(String(value)).times(100).toFixed(places)}%`);

/** An amount in the valuation's own unit: "1,234.5". */
export const amount = (value: Figure) => groupDigits(toDecimal(String(value)), 1);

export const unitName = (unit: string) => (unit === "1000000" ? "millions" : unit === "1000" ? "thousands" : "units");
