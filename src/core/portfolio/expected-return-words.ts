import { toDecimal, type Decimal } from "@/core/finance";
import { RANKING_YEARS } from "./expected-returns";

/** Whether a yearly return (a fraction) is less than the percentage asked for. */
export const earnsTooLittle = (expects: Decimal, asksPercent: Decimal | null) => asksPercent !== null && expects.lessThan(toDecimal(asksPercent).dividedBy(100));

/** "The valuation expects about 6.8% a year over 3 years, less than the 10% you ask for." `suggested` while the 10% is Orion's own. */
export function expectsText(expects: Decimal, asksPercent: Decimal | null, suggested: boolean): string {
  const size = `${expects.abs().times(100).toFixed(1)}%`;
  const short = earnsTooLittle(expects, asksPercent) ? `, less than the ${asksPercent!.toString()}% ${suggested ? "Orion suggests asking for" : "you ask for"}` : "";
  return `The valuation expects ${expects.isNegative() ? `a loss of about ${size}` : `about ${size}`} a year over ${RANKING_YEARS} years${short}`;
}
