import type { Decimal } from "@/core/finance";
import type { AccountSnapshot } from "@/core/portfolio";
import { countryOfExchange } from "./stress-test";

export interface AllocationHolding {
  securityId: string;
  ticker: string;
  name: string;
  country: string;
  currency: string;
  type: string;
  /** Market value in the account's base currency. */
  value: Decimal;
}

type SecurityInfo = { ticker: string; name: string; currency: string; type: string; exchangeCode: string };

/** Priced holdings of the given accounts, for allocation tables; unpriced ones are returned separately. */
export function allocationHoldings(accounts: readonly AccountSnapshot[], securities: ReadonlyMap<string, SecurityInfo>): { holdings: AllocationHolding[]; unpriced: string[] } {
  const holdings: AllocationHolding[] = [];
  const unpriced = new Set<string>();
  for (const account of accounts) {
    for (const h of account.valuation?.holdings ?? []) {
      const s = securities.get(h.securityId);
      if (!s || h.marketValue === null) {
        unpriced.add(s?.ticker ?? "Unknown");
        continue;
      }
      holdings.push({
        securityId: h.securityId,
        ticker: s.ticker,
        name: s.name,
        country: countryOfExchange(s.exchangeCode),
        currency: s.currency,
        type: s.type,
        value: h.marketValue,
      });
    }
  }
  return { holdings, unpriced: [...unpriced].sort() };
}
