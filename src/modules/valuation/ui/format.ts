import { groupDigits, priceText, toDecimal, type Decimal } from "@/core/finance";
import { RANKING_YEARS } from "@/core/portfolio";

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

/** Whether a yearly return (a fraction) is less than the percentage asked for. */
export const earnsTooLittle = (expects: Decimal, asksPercent: Decimal | null) => asksPercent !== null && expects.lessThan(asksPercent.dividedBy(100));

/** "The valuation expects about 6.8% a year over 3 years, less than the 10% you ask for." `suggested` while the 10% is Orion's own. */
export function expectsText(expects: Decimal, asksPercent: Decimal | null, suggested: boolean): string {
  const size = percent(expects.abs());
  const short = earnsTooLittle(expects, asksPercent) ? `, less than the ${asksPercent!.toString()}% ${suggested ? "Orion suggests asking for" : "you ask for"}` : "";
  return `The valuation expects ${expects.isNegative() ? `a loss of about ${size}` : `about ${size}`} a year over ${RANKING_YEARS} years${short}`;
}
