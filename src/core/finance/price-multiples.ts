import { businessProfit } from "./business-profit";
import type { CurrencyCode } from "./currency";
import { freeCashFlow } from "./cash-flow";
import { toDecimal, type Decimal } from "./decimal";
import { listedPart } from "./listed-part";
import type { ReportedPeriod } from "./ratios";

/**
 * How a share price compares with one year's accounts: price over profit
 * per share, and cash left after investment as a share of the price. A first
 * look at how expensive a company is, before anyone values it. Pure.
 *
 *   market value = price x diluted shares
 *   P/E          = market value / business profit (null for a loss; business-profit.ts)
 *   cash yield   = free cash flow x the part shareholders own / market value  (negative when cash was burnt; listed-part.ts)
 *
 * When the accounts are in another currency the price is turned into it first,
 * at `toAccounts`: 1 unit of the price's currency = that many of the accounts'.
 */

export interface PriceMultiples {
  readonly fiscalPeriod: string;
  readonly marketValue: Decimal;
  readonly currency: CurrencyCode;
  readonly pe: Decimal | null;
  /** P/E on net income as reported, only when investment gains or a sold business make it differ; null for a reported loss. */
  readonly reportedPe?: Decimal | null;
  readonly lossMaking: boolean;
  readonly cashYield: Decimal | null;
}

/** The multiples, or the reason there are none. */
export function priceMultiples(price: { readonly close: Decimal; readonly currency: CurrencyCode }, period: ReportedPeriod, toAccounts: Decimal | null = null): PriceMultiples | { readonly missing: string } {
  const rate = price.currency === period.currency ? toDecimal(1) : toAccounts;
  if (!rate?.greaterThan(0)) return { missing: `Its accounts are in ${period.currency} and its price in ${price.currency}.` };
  const { diluted_shares: shares, net_income: reported } = period.lines;
  const profit = businessProfit(period.lines);
  if (!price.close.greaterThan(0)) return { missing: "It has no price above zero." };
  if (!shares?.greaterThan(0)) return { missing: "Its accounts don't give the number of shares." };
  const marketValue = price.close.times(rate).times(shares);
  const cash = freeCashFlow(period.lines);
  if (!profit && !cash) return { missing: "Its accounts give neither profit nor cash flow." };
  return {
    fiscalPeriod: period.fiscalPeriod,
    marketValue,
    currency: period.currency,
    pe: profit?.greaterThan(0) ? marketValue.dividedBy(profit) : null,
    ...(reported && profit && !reported.equals(profit) ? { reportedPe: reported.greaterThan(0) ? marketValue.dividedBy(reported) : null } : {}),
    lossMaking: profit ? !profit.greaterThan(0) : false,
    cashYield: cash ? cash.times(listedPart(period.lines)).dividedBy(marketValue) : null,
  };
}
