import { capitalGainsSummary, type CapitalGainsSummary, type Decimal, type PlainDate } from "@/core/finance";
import { portfolioSnapshot, type PortfolioDatabase, type PortfolioSnapshot } from "./snapshot";

export interface CapitalGainsReport {
  readonly snapshot: PortfolioSnapshot;
  /** One summary per base currency, over the accounts whose ledger works out. */
  readonly summaries: readonly { readonly baseCurrency: string; readonly accountNames: readonly string[]; readonly summary: CapitalGainsSummary }[];
  readonly accountsWithProblems: readonly string[];
}

/** Capital gains by financial year across the user's accounts (see `capitalGainsSummary`). Read only. */
export async function loadCapitalGains(db: PortfolioDatabase, userId: string, asOf: PlainDate): Promise<CapitalGainsReport> {
  const snapshot = await portfolioSnapshot(db, userId, asOf);
  const healthy = snapshot.accounts.filter((a) => a.ledger);
  const bases = [...new Set(healthy.map((a) => a.account.baseCurrency))].sort();
  const summaries = bases.map((base) => {
    const accounts = healthy.filter((a) => a.account.baseCurrency === base);
    const unitValues = new Map<string, Decimal>();
    for (const a of accounts) {
      for (const h of a.valuation?.holdings ?? []) {
        if (h.marketValue !== null && !h.quantity.isZero()) unitValues.set(h.securityId, h.marketValue.dividedBy(h.quantity));
      }
    }
    return {
      baseCurrency: base,
      accountNames: accounts.map((a) => a.account.name),
      summary: capitalGainsSummary({
        asOf,
        gains: accounts.flatMap((a) => a.ledger!.realisedGains),
        parcels: accounts.flatMap((a) => a.ledger!.parcels),
        unitValues,
      }),
    };
  });
  return { snapshot, summaries, accountsWithProblems: snapshot.accounts.filter((a) => a.problem).map((a) => a.account.name) };
}
