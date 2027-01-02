import { toDecimal, type Decimal } from "./decimal";
import type { StandardLineCode } from "./statement-lines";

/** A printed line for the profit or loss after tax of businesses sold or being sold: "Profit from discontinued operations". */
export function isDiscontinued(label: string): boolean {
  return /discontinued operations?/i.test(label) && !/per share|before|\btax (expense|benefit)|revenue|\bcontinuing/i.test(label);
}

/** A tax rate outside this range says more about one-off tax items than about tax on a gain. */
const HIGHEST_USABLE_RATE = toDecimal("0.5");

/**
 * What the business itself earned in a year (D-097): net income without the
 * gains and losses on investments and disposals that the report includes in
 * profit before tax, after tax at the year's own rate, and without what came
 * from businesses sold or being sold, which is after tax already (D-212).
 * Null without net income. Net income as reported when the accounts give neither.
 *
 *   rate            = income tax / profit before tax
 *   business profit = net income - discontinued operations - investment gains x (1 - rate)
 *
 * When the rate is not usable (a loss, a tax credit, or over half), the gains
 * come off in full, which never flatters a company that reported a gain.
 */
export function businessProfit(lines: Readonly<Partial<Record<StandardLineCode, Decimal>>>): Decimal | null {
  const { net_income: reported, discontinued_operations: sold, investment_gains: gains, pretax_income: pretax, income_tax: tax } = lines;
  if (!reported) return null;
  const net = reported.minus(sold ?? 0);
  if (!gains || gains.isZero()) return net;
  const rate = pretax?.greaterThan(0) && tax ? tax.dividedBy(pretax) : null;
  const usable = rate && !rate.isNegative() && !rate.greaterThan(HIGHEST_USABLE_RATE) ? rate : toDecimal(0);
  return net.minus(gains.times(toDecimal(1).minus(usable)));
}
