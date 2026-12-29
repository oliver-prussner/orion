import type { CurrencyCode } from "./currency";
import { freeCashFlow } from "./cash-flow";
import type { Decimal } from "./decimal";
import type { ReportedPeriod } from "./ratios";

/**
 * How a share price compares with one year's accounts: price over profit
 * per share, and cash left after investment as a share of the price. A first
 * look at how expensive a company is, before anyone values it. Pure.
 *
 *   market value = price x diluted shares
 *   P/E          = market value / net income      (null for a loss)
 *   cash yield   = free cash flow / market value  (negative when cash was burnt)
 */

export interface PriceMultiples {
  readonly fiscalPeriod: string;
  readonly marketValue: Decimal;
  readonly currency: CurrencyCode;
  readonly pe: Decimal | null;
  readonly lossMaking: boolean;
  readonly cashYield: Decimal | null;
}

/** The multiples, or the reason there are none. */
export function priceMultiples(price: { readonly close: Decimal; readonly currency: CurrencyCode }, period: ReportedPeriod): PriceMultiples | { readonly missing: string } {
  if (price.currency !== period.currency) return { missing: `Its accounts are in ${period.currency} and its price in ${price.currency}.` };
  const { diluted_shares: shares, net_income: profit, operating_cash_flow: operating, capital_expenditure: capex } = period.lines;
  if (!price.close.greaterThan(0)) return { missing: "It has no price above zero." };
  if (!shares?.greaterThan(0)) return { missing: "Its accounts don't give the number of shares." };
  const marketValue = price.close.times(shares);
  const cash = operating && capex ? freeCashFlow(operating, capex) : null;
  if (!profit && !cash) return { missing: "Its accounts give neither profit nor cash flow." };
  return {
    fiscalPeriod: period.fiscalPeriod,
    marketValue,
    currency: period.currency,
    pe: profit?.greaterThan(0) ? marketValue.dividedBy(profit) : null,
    lossMaking: profit ? !profit.greaterThan(0) : false,
    cashYield: cash ? cash.dividedBy(marketValue) : null,
  };
}
