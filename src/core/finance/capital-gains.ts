import { addDays, addYears, daysBetween, isAfter, isBefore, type PlainDate } from "./dates";
import { Decimal } from "./decimal";
import type { Parcel, RealisedGain } from "./ledger";
import { australianFinancialYear, heldLongEnoughForCgtDiscount, netCapitalGainAfterLosses } from "./tax-year";

/**
 * Capital gains by Australian financial year, across accounts, from the FIFO
 * ledger: each disposal (parcel by parcel) with whether it qualifies for the
 * 12-month discount, net capital gain per year with this year's losses and
 * losses carried forward from earlier years in Orion, and open parcels that
 * will soon qualify for the discount. Pure.
 *
 * A calculation to check with an accountant, not tax advice: it uses the 50%
 * discount for individuals, applies losses to non-discountable gains first
 * (the lowest result), uses FIFO parcels per account, and knows nothing of
 * losses from before the first transaction in Orion, other assets, or
 * exemptions.
 */

export interface Disposal extends RealisedGain {
  readonly financialYear: number;
  readonly discountEligible: boolean;
}

export interface CapitalGainsYear {
  readonly financialYear: number;
  readonly discountableGains: Decimal;
  readonly otherGains: Decimal;
  /** This year's capital losses, as a positive number. */
  readonly losses: Decimal;
  /** Unused losses carried in from earlier years in Orion. */
  readonly lossesBroughtForward: Decimal;
  /** How much of those this year used. */
  readonly lossesBroughtForwardUsed: Decimal;
  readonly netCapitalGain: Decimal;
  /** Unused losses to carry into next year. */
  readonly lossesCarriedForward: Decimal;
  readonly disposals: readonly Disposal[];
}

export interface ParcelNearingDiscount {
  readonly securityId: string;
  readonly acquiredOn: PlainDate;
  /** The first day a sale qualifies for the discount. */
  readonly eligibleOn: PlainDate;
  readonly daysToGo: number;
  readonly quantity: Decimal;
  readonly costBase: Decimal;
  /** Gain at today's price; null without one. */
  readonly unrealisedGain: Decimal | null;
}

export interface CapitalGainsSummary {
  readonly asOf: PlainDate;
  readonly currentFinancialYear: number;
  /** Oldest first, from the first disposal's year to the current year. */
  readonly years: readonly CapitalGainsYear[];
  /** Open parcels not yet held long enough, soonest first, within `withinDays`. */
  readonly nearingDiscount: readonly ParcelNearingDiscount[];
}

/** First day a sale of a parcel bought on `acquiredOn` gets the discount (see heldLongEnoughForCgtDiscount). */
export function discountEligibleFrom(acquiredOn: PlainDate): PlainDate {
  return addDays(addYears(acquiredOn, 1), 1);
}

export function capitalGainsSummary(input: {
  asOf: PlainDate;
  gains: readonly RealisedGain[];
  parcels: readonly Parcel[];
  /** Value of one unit today in the base currency, per security. */
  unitValues: ReadonlyMap<string, Decimal>;
  /** How far ahead to look for parcels nearing the discount. Default 90 days. */
  withinDays?: number;
}): CapitalGainsSummary {
  const zero = new Decimal(0);
  const { asOf } = input;
  const current = australianFinancialYear(asOf);
  const disposals: Disposal[] = input.gains
    .filter((g) => !isAfter(g.disposedOn, asOf))
    .map((g) => ({ ...g, financialYear: australianFinancialYear(g.disposedOn), discountEligible: heldLongEnoughForCgtDiscount(g.acquiredOn, g.disposedOn) }))
    .sort((a, b) => a.disposedOn.localeCompare(b.disposedOn) || a.securityId.localeCompare(b.securityId));

  const years: CapitalGainsYear[] = [];
  if (disposals.length > 0) {
    let carried = zero;
    for (let fy = disposals[0]!.financialYear; fy <= current; fy++) {
      const mine = disposals.filter((d) => d.financialYear === fy);
      const sum = (pick: (d: Disposal) => boolean) => mine.filter(pick).reduce((s, d) => s.plus(d.gain), zero);
      const discountable = sum((d) => !d.gain.isNegative() && d.discountEligible);
      const other = sum((d) => !d.gain.isNegative() && !d.discountEligible);
      const losses = sum((d) => d.gain.isNegative()).negated();
      // Current-year losses come off first, then those carried forward; both in the same order, so together.
      const net = netCapitalGainAfterLosses(discountable, other, losses.plus(carried));
      const usedFromPrior = Decimal.max(zero, net.lossUsed.minus(losses));
      years.push({
        financialYear: fy,
        discountableGains: discountable,
        otherGains: other,
        losses,
        lossesBroughtForward: carried,
        lossesBroughtForwardUsed: usedFromPrior,
        netCapitalGain: net.netCapitalGain,
        lossesCarriedForward: net.unusedLoss,
        disposals: mine,
      });
      carried = net.unusedLoss;
    }
  }

  const horizon = addDays(asOf, input.withinDays ?? 90);
  const nearingDiscount: ParcelNearingDiscount[] = input.parcels
    .map((p) => ({ p, eligibleOn: discountEligibleFrom(p.acquiredOn) }))
    .filter(({ eligibleOn }) => isAfter(eligibleOn, asOf) && !isAfter(eligibleOn, horizon))
    .map(({ p, eligibleOn }) => {
      const unit = input.unitValues.get(p.securityId);
      return {
        securityId: p.securityId,
        acquiredOn: p.acquiredOn,
        eligibleOn,
        daysToGo: daysBetween(asOf, eligibleOn),
        quantity: p.quantity,
        costBase: p.costBase,
        unrealisedGain: unit === undefined ? null : unit.times(p.quantity).minus(p.costBase),
      };
    })
    .sort((a, b) => (isBefore(a.eligibleOn, b.eligibleOn) ? -1 : isBefore(b.eligibleOn, a.eligibleOn) ? 1 : a.securityId.localeCompare(b.securityId)));

  return { asOf, currentFinancialYear: current, years, nearingDiscount };
}
