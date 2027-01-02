import { addYears, dateParts, isAfter, plainDate, type PlainDate } from "./dates";
import { toDecimal, type Decimal } from "./decimal";
import type { IncomeRecord, RealisedGain } from "./ledger";

/**
 * Australian financial-year summaries of realised gains and income. Pure, and
 * an estimate only: it knows nothing of capital losses carried forward from
 * earlier years, other assets, or the owner's tax situation.
 */

/**
 * From this day gains build up under new rules (Treasury Laws Amendment (Tax
 * Reform No. 1) Act 2026; ATO, "Capital gains tax reform"): the cost is raised
 * for inflation instead of the 50% discount, and at least 30% tax is paid. Gains
 * made before it keep the discount, also when the sale comes later, and losses
 * then come off those gains first. Orion does not work out sales from this day
 * yet (D-201).
 */
export const CGT_REFORM_FROM: PlainDate = plainDate("2027-07-01");

/** The Australian financial year a date falls in, named by its ending year: 2025-07-01 → 2026 ("FY2026"). */
export function australianFinancialYear(date: PlainDate): number {
  const { year, month } = dateParts(date);
  return month >= 7 ? year + 1 : year;
}

/**
 * True when a disposal qualifies for the CGT discount on time held: the asset was
 * owned for at least 12 months, not counting the day of acquisition or the day of
 * the CGT event (ATO, "CGT discount"; TD 2002/10). Bought 2025-01-01: a sale on
 * 2026-01-02 qualifies, a sale on 2026-01-01 does not.
 */
export function heldLongEnoughForCgtDiscount(acquiredOn: PlainDate, disposedOn: PlainDate): boolean {
  return isAfter(disposedOn, addYears(acquiredOn, 1));
}

export interface FinancialYearSummary {
  /** Ending year, e.g. 2026 for 1 July 2025 to 30 June 2026. */
  readonly financialYear: number;
  /** Gains on parcels held long enough for the discount, before losses. */
  readonly discountableGains: Decimal;
  /** Gains on parcels held for a shorter time. */
  readonly otherGains: Decimal;
  /** Capital losses in the year, as a positive number. */
  readonly losses: Decimal;
  /**
   * Net capital gain with the 50% individual discount: losses are applied first to
   * gains that get no discount (the order the ATO allows that gives the lowest
   * result), the discount then halves what remains of discountable gains. Zero
   * when losses exceed gains.
   */
  readonly netCapitalGain: Decimal;
  /** Capital loss left over to carry forward when losses exceed gains. */
  readonly netCapitalLoss: Decimal;
  readonly dividends: Decimal;
  readonly interest: Decimal;
  readonly frankingCredits: Decimal;
  readonly withholdingTax: Decimal;
}

/** One summary per financial year that has a disposal or income, oldest first. */
export function summariseFinancialYears(gains: readonly RealisedGain[], income: readonly IncomeRecord[]): FinancialYearSummary[] {
  const zero = toDecimal(0);
  const years = new Map<number, { discountable: Decimal; other: Decimal; losses: Decimal; dividends: Decimal; interest: Decimal; franking: Decimal; withholding: Decimal }>();
  const year = (fy: number) => {
    let y = years.get(fy);
    if (!y) {
      y = { discountable: zero, other: zero, losses: zero, dividends: zero, interest: zero, franking: zero, withholding: zero };
      years.set(fy, y);
    }
    return y;
  };

  for (const g of gains) {
    const y = year(australianFinancialYear(g.disposedOn));
    if (g.gain.isNegative()) y.losses = y.losses.plus(g.gain.negated());
    else if (heldLongEnoughForCgtDiscount(g.acquiredOn, g.disposedOn)) y.discountable = y.discountable.plus(g.gain);
    else y.other = y.other.plus(g.gain);
  }
  for (const r of income) {
    const y = year(australianFinancialYear(r.date));
    if (r.type === "dividend") y.dividends = y.dividends.plus(r.gross);
    else y.interest = y.interest.plus(r.gross);
    y.franking = y.franking.plus(r.frankingCredit);
    y.withholding = y.withholding.plus(r.withholdingTax);
  }

  return [...years.entries()]
    .sort(([a], [b]) => a - b)
    .map(([financialYear, y]) => {
      const { netCapitalGain, unusedLoss: netCapitalLoss } = netCapitalGainAfterLosses(y.discountable, y.other, y.losses);
      return {
        financialYear,
        discountableGains: y.discountable,
        otherGains: y.other,
        losses: y.losses,
        netCapitalGain,
        netCapitalLoss,
        dividends: y.dividends,
        interest: y.interest,
        frankingCredits: y.franking,
        withholdingTax: y.withholding,
      };
    });
}

/**
 * Net capital gain for individuals: losses are applied first to gains that get
 * no discount (the order the ATO allows that gives the lowest result), then to
 * discountable gains, and the 50% discount halves what remains of those.
 * `unusedLoss` is what is left to carry forward when losses exceed gains.
 */
export function netCapitalGainAfterLosses(discountable: Decimal, other: Decimal, losses: Decimal): { netCapitalGain: Decimal; unusedLoss: Decimal; lossUsed: Decimal } {
  const zero = toDecimal(0);
  const lossLeftAfterOther = losses.minus(other);
  const otherAfterLosses = lossLeftAfterOther.isNegative() ? lossLeftAfterOther.negated() : zero;
  const lossForDiscountable = lossLeftAfterOther.isNegative() ? zero : lossLeftAfterOther;
  const discountableAfterLosses = discountable.minus(lossForDiscountable);
  const unusedLoss = discountableAfterLosses.isNegative() ? discountableAfterLosses.negated() : zero;
  const netCapitalGain = discountableAfterLosses.isNegative() ? otherAfterLosses : otherAfterLosses.plus(discountableAfterLosses.dividedBy(2));
  return { netCapitalGain, unusedLoss, lossUsed: losses.minus(unusedLoss) };
}
