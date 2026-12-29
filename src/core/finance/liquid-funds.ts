import { toDecimal, type Decimal } from "./decimal";
import type { StandardLineCode } from "./statement-lines";

type BalanceLines = Readonly<Partial<Record<StandardLineCode, Decimal>>>;

/**
 * Money a company could spend or repay debt with soon (D-098): cash, plus term
 * deposits and short-term investments where the report shows them. The one
 * definition for net debt, working capital, invested capital and the cash a
 * valuation starts from. Null when the report gives no cash.
 */
export function liquidFunds(lines: BalanceLines): Decimal | null {
  return lines.cash ? lines.cash.plus(lines.short_term_investments ?? toDecimal(0)) : null;
}

const DEPOSIT = /\bterm deposits?\b|\bshort[- ]term (investments?|deposits?|securities)\b|\bmarketable securities\b/i;
const NOT_FREE = /non[- ]?current|long[- ]term|restrict|liabilit|security deposit|pledged|cash and/i;

/**
 * Whether a balance sheet line kept only as reported is a term deposit or
 * short-term investment, going by its printed label. "Cash and short-term
 * deposits" is the cash line itself, and money the company cannot use freely
 * is left out.
 */
export function isShortTermInvestment(label: string): boolean {
  return DEPOSIT.test(label) && !NOT_FREE.test(label);
}
