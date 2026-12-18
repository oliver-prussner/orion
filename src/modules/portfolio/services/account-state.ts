import type { PortfolioRepository } from "@/core/db/repositories/portfolio";
import { currency, holdingsFromParcels, replayLedger, type Holding, type LedgerResult } from "@/core/finance";
import { toLedgerEvents } from "@/core/portfolio";

export interface AccountState extends LedgerResult {
  readonly holdings: readonly Holding[];
}

/** Derives an account's parcels, holdings, gains, income and cash from its transactions. */
export async function accountState(repo: PortfolioRepository, accountId: string): Promise<AccountState> {
  const account = await repo.getAccount(accountId);
  if (!account) throw new Error(`Account ${accountId} not found`);
  const result = replayLedger(currency(account.baseCurrency), toLedgerEvents(await repo.listTransactions(accountId)));
  return { ...result, holdings: holdingsFromParcels(result.parcels) };
}
