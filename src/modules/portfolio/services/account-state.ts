import type { PortfolioRepository, TransactionRow } from "@/core/db/repositories/portfolio";
import { currency, holdingsFromParcels, replayLedger, type Holding, type LedgerResult } from "@/core/finance";
import { toLedgerEvents } from "@/core/portfolio";

export interface AccountState extends LedgerResult {
  readonly holdings: readonly Holding[];
}

/** Derives an account's parcels, holdings, gains, income and cash from its transactions. */
export async function accountState(repo: PortfolioRepository, accountId: string): Promise<AccountState> {
  const [account, transactions] = await Promise.all([repo.getAccount(accountId), repo.listTransactions(accountId)]);
  if (!account) throw new Error(`Account ${accountId} not found`);
  return stateOf(account.baseCurrency, transactions);
}

/** The same, for a caller that has already read the transactions (in ledger order). */
export function stateOf(baseCurrency: string, transactions: readonly TransactionRow[]): AccountState {
  const result = replayLedger(currency(baseCurrency), toLedgerEvents(transactions));
  return { ...result, holdings: holdingsFromParcels(result.parcels) };
}
