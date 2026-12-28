import { groupDigits, type CapitalGainsYear, type Decimal, type Disposal } from "@/core/finance";
import { shortDate } from "@/lib/ui/dates";

export interface GainLine {
  readonly label: string;
  readonly value: string;
}

export interface SaleView {
  readonly id: string;
  readonly ticker: string;
  readonly gain: string;
  readonly loss: boolean;
  readonly sold: string;
  readonly units: string;
  readonly cost: string;
  readonly proceeds: string;
  /** Why the discount does or does not apply, in words. */
  readonly detail: string;
}

export interface GainsYearView {
  readonly id: string;
  readonly label: string;
  readonly heading: string;
  readonly net: string;
  /** The steps from gross gains to the net figure, leaving out steps that are zero. */
  readonly steps: readonly GainLine[];
  readonly carried: string | null;
  readonly sales: readonly SaleView[];
}

const MINUS = "\u2212";
const cents = (v: Decimal) => `$${groupDigits(v, 2)}`;
const signed = (v: Decimal) => (v.isNegative() ? `${MINUS}${cents(v.abs())}` : `+${cents(v)}`);
const longYear = (d: Disposal["acquiredOn"]) => `${shortDate(d)} ${d.slice(0, 4)}`;

/** What the 12-month discount took off: gains left after all losses, less the net gain. */
export function discountTaken(y: Pick<CapitalGainsYear, "discountableGains" | "otherGains" | "losses" | "lossesBroughtForwardUsed" | "netCapitalGain">): Decimal {
  const left = y.discountableGains.plus(y.otherGains).minus(y.losses).minus(y.lossesBroughtForwardUsed);
  return left.isNegative() ? left.times(0) : left.minus(y.netCapitalGain);
}

export function gainsYears(years: readonly CapitalGainsYear[], current: number, tickerOf: (id: string) => string): GainsYearView[] {
  return [...years].reverse().map((y) => ({
    id: String(y.financialYear),
    label: `FY${y.financialYear}`,
    heading: `Net capital gain, year to 30 June ${y.financialYear}${y.financialYear === current ? ", so far" : ""}`,
    net: cents(y.netCapitalGain),
    steps: [
      { label: "Gains held over 12 months", amount: y.discountableGains },
      { label: "Other gains", amount: y.otherGains },
      { label: "Losses this year", amount: y.losses.negated() },
      { label: "Losses from earlier years", amount: y.lossesBroughtForwardUsed.negated() },
      { label: "12-month discount", amount: discountTaken(y).negated() },
    ]
      .filter((s) => !s.amount.isZero())
      .map((s) => ({ label: s.label, value: signed(s.amount) })),
    carried: y.lossesCarriedForward.isZero() ? null : cents(y.lossesCarriedForward),
    sales: y.disposals.map((d, i) => ({
      id: `${d.saleEventId}-${d.sourceEventId}-${i}`,
      ticker: tickerOf(d.securityId),
      gain: signed(d.gain),
      loss: d.gain.isNegative(),
      sold: longYear(d.disposedOn),
      units: groupDigits(d.quantity, d.quantity.isInteger() ? 0 : 2),
      cost: cents(d.costBase),
      proceeds: cents(d.proceeds),
      detail: `Bought ${longYear(d.acquiredOn)}. ${d.gain.isNegative() ? "A loss, which comes off your gains." : d.discountEligible ? "Held over 12 months, so it gets the 50% discount." : "Held under 12 months, so no discount."}`,
    })),
  }));
}
