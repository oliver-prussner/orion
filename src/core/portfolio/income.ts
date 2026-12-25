import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { incomeView, type IncomeView, type PlainDate, type ProviderDividend } from "@/core/finance";
import { portfolioSnapshot, type PortfolioDatabase, type PortfolioSnapshot } from "./snapshot";

const PROVIDER_NAMES: Record<string, string> = { eodhd: "EODHD" };

export interface IncomeReport {
  readonly snapshot: PortfolioSnapshot;
  /** One view per base currency, over the accounts whose ledger works out. */
  readonly views: readonly { readonly baseCurrency: string; readonly accountNames: readonly string[]; readonly view: IncomeView }[];
  /** Held securities whose dividend history has not been read yet. */
  readonly dividendsNotLoaded: readonly string[];
  /** Accounts left out because their ledger cannot be replayed. */
  readonly accountsWithProblems: readonly string[];
}

/**
 * Dividend income received and expected across the user's accounts (see
 * `incomeView`), with the providers' dividend history and declared dividends
 * for the held securities. Read only.
 */
export async function loadIncome(db: PortfolioDatabase, userId: string, asOf: PlainDate): Promise<IncomeReport> {
  const snapshot = await portfolioSnapshot(db, userId, asOf);
  const healthy = snapshot.accounts.filter((a) => a.ledger && a.valuation);
  const held = [...new Set(healthy.flatMap((a) => a.valuation!.holdings.map((h) => h.securityId)))];
  const repository = corporateActionsRepository(db);
  const [actions, checked] = await Promise.all([repository.listForSecurities(held), repository.checkedAmong(held)]);
  const unchecked = new Set(held.filter((id) => !checked.has(id)));
  const dividends: ProviderDividend[] = actions.flatMap((a) =>
    a.type === "dividend"
      ? [{ securityId: a.securityId, exDate: a.exDate, payDate: a.payDate, amount: a.amount, currency: a.currency, frankingPercent: a.frankingPercent, provider: PROVIDER_NAMES[a.provider] ?? a.provider }]
      : [],
  );
  const bases = [...new Set(healthy.map((a) => a.account.baseCurrency))].sort();
  const views = bases.map((base) => {
    const accounts = healthy.filter((a) => a.account.baseCurrency === base);
    return {
      baseCurrency: base,
      accountNames: accounts.map((a) => a.account.name),
      view: incomeView({
        asOf,
        baseCurrency: accounts[0]!.ledger!.baseCurrency,
        accounts: accounts.map((a) => ({ events: a.events, ledger: a.ledger!, holdings: a.valuation!.holdings })),
        dividends,
        unchecked,
      }),
    };
  });
  return { snapshot, views, dividendsNotLoaded: [...unchecked], accountsWithProblems: snapshot.accounts.filter((a) => a.problem).map((a) => a.account.name) };
}
