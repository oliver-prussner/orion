import { discountEligibleFrom } from "./capital-gains";
import { daysBetween, isAfter, isBefore, type PlainDate } from "./dates";
import { Decimal, toDecimal } from "./decimal";
import type { Parcel } from "./ledger";
import { australianFinancialYear, CGT_REFORM_FROM, netCapitalGainAfterLosses } from "./tax-year";

/**
 * "What if I sell this?" (D-201): the capital gain of selling some units, the
 * oldest parcels first, what it adds to the tax year's net capital gain after
 * the gains and losses already made, and what waiting for the 12-month discount
 * would save at the same price. Pure. A calculation, not tax advice, with the
 * same limits as `capitalGainsSummary`; brokerage on the sale is left out.
 *
 * Sales from 1 July 2027 fall under new rules (`CGT_REFORM_FROM`) that need the
 * price on that day and an inflation index, so no tax is worked out for them.
 * A wait that ends after that date still can be: at the same price the whole
 * gain was made before it, and keeps the discount.
 */

export interface SoldParcel {
  readonly acquiredOn: PlainDate;
  readonly quantity: Decimal;
  readonly costBase: Decimal;
  readonly gain: Decimal;
}

/** The part of each parcel sold, oldest first. Never more than is held. */
export function oldestParcelsSold(units: Decimal, unitValue: Decimal, parcels: readonly Parcel[]): SoldParcel[] {
  const out: SoldParcel[] = [];
  let left = units;
  for (const p of [...parcels].sort((a, b) => a.acquiredOn.localeCompare(b.acquiredOn))) {
    if (!left.greaterThan(0)) break;
    const quantity = Decimal.min(left, p.quantity);
    left = left.minus(quantity);
    const costBase = p.costBase.times(quantity).dividedBy(p.quantity);
    out.push({ acquiredOn: p.acquiredOn, quantity, costBase, gain: quantity.times(unitValue).minus(costBase) });
  }
  return out;
}

/** Gains and losses already made in the tax year, before this sale. */
export interface TaxYearSoFar {
  readonly discountableGains: Decimal;
  readonly otherGains: Decimal;
  /** This year's losses plus those brought forward, as a positive number. */
  readonly losses: Decimal;
}

export interface SaleTax {
  /** What the sale adds to the year's net capital gain; negative when its loss takes some away. */
  readonly addedToTaxableGains: Decimal;
  /** Capital loss it leaves to carry into later years, on top of what was there. */
  readonly extraLossToCarry: Decimal;
  /** Gains of this sale covered by losses made elsewhere. */
  readonly lossesUsed: Decimal;
}

export interface SaleEffect {
  readonly units: Decimal;
  readonly unitsHeld: Decimal;
  readonly proceeds: Decimal;
  readonly costBase: Decimal;
  readonly gain: Decimal;
  /** Profit on parcels already past 12 months. */
  readonly discountableGain: Decimal;
  /** Profit on parcels not there yet. */
  readonly undiscountedGain: Decimal;
  /** Null from 1 July 2027: see above. */
  readonly tax: SaleTax | null;
  /** The first day every parcel with a profit gets the discount, when that would lower the taxable gain. */
  readonly wait: {
    readonly until: PlainDate;
    readonly days: number;
    readonly addedToTaxableGains: Decimal;
    /** How much less would be taxed, at the same price. */
    readonly lessTaxable: Decimal;
    readonly nextTaxYear: boolean;
    /** True when the wait ends under the 2027 rules, which tax any later rise differently. */
    readonly underNewRules: boolean;
  } | null;
}

const ZERO = toDecimal(0);
const sum = (values: readonly Decimal[]) => values.reduce((s, v) => s.plus(v), ZERO);

function taxOf(sold: readonly SoldParcel[], soldOn: PlainDate, year: TaxYearSoFar): SaleTax {
  const profit = (eligible: boolean) => sum(sold.filter((p) => p.gain.greaterThan(0) && !isAfter(discountEligibleFrom(p.acquiredOn), soldOn) === eligible).map((p) => p.gain));
  const losses = sum(sold.filter((p) => p.gain.isNegative()).map((p) => p.gain.negated()));
  const before = netCapitalGainAfterLosses(year.discountableGains, year.otherGains, year.losses);
  const after = netCapitalGainAfterLosses(year.discountableGains.plus(profit(true)), year.otherGains.plus(profit(false)), year.losses.plus(losses));
  return {
    addedToTaxableGains: after.netCapitalGain.minus(before.netCapitalGain),
    extraLossToCarry: Decimal.max(ZERO, after.unusedLoss.minus(before.unusedLoss)),
    lossesUsed: Decimal.max(ZERO, before.unusedLoss.minus(after.unusedLoss)),
  };
}

export function saleEffect(input: { units: Decimal; unitValue: Decimal; parcels: readonly Parcel[]; asOf: PlainDate; year: TaxYearSoFar }): SaleEffect {
  const { units, unitValue, parcels, asOf, year } = input;
  const unitsHeld = sum(parcels.map((p) => p.quantity));
  if (!unitValue.greaterThan(0)) throw new RangeError("A unit must be worth more than zero.");
  if (!units.greaterThan(0) || units.greaterThan(unitsHeld)) throw new RangeError("Sell more than zero units and no more than are held.");
  const sold = oldestParcelsSold(units, unitValue, parcels);
  const notYet = sold.filter((p) => p.gain.greaterThan(0) && isAfter(discountEligibleFrom(p.acquiredOn), asOf));
  const undiscountedGain = sum(notYet.map((p) => p.gain));
  const tax = isBefore(asOf, CGT_REFORM_FROM) ? taxOf(sold, asOf, year) : null;

  let wait: SaleEffect["wait"] = null;
  const until = notYet.map((p) => discountEligibleFrom(p.acquiredOn)).sort().at(-1);
  if (tax && until) {
    const nextTaxYear = australianFinancialYear(until) !== australianFinancialYear(asOf);
    // A later tax year starts with only the losses this one could not use.
    const then = nextTaxYear ? { discountableGains: ZERO, otherGains: ZERO, losses: netCapitalGainAfterLosses(year.discountableGains, year.otherGains, year.losses).unusedLoss } : year;
    const later = taxOf(sold, until, then).addedToTaxableGains;
    const lessTaxable = tax.addedToTaxableGains.minus(later);
    if (lessTaxable.greaterThan(0)) wait = { until, days: daysBetween(asOf, until), addedToTaxableGains: later, lessTaxable, nextTaxYear, underNewRules: !isBefore(until, CGT_REFORM_FROM) };
  }
  return {
    units,
    unitsHeld,
    proceeds: units.times(unitValue),
    costBase: sum(sold.map((p) => p.costBase)),
    gain: sum(sold.map((p) => p.gain)),
    discountableGain: sum(sold.filter((p) => p.gain.greaterThan(0)).map((p) => p.gain)).minus(undiscountedGain),
    undiscountedGain,
    tax,
    wait,
  };
}
