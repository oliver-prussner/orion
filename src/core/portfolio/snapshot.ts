import { cache } from "react";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { portfolioRepository, type AccountRow, type TransactionRow } from "@/core/db/repositories/portfolio";
import { fxRatesRepository, type StoredFxRate } from "@/core/db/repositories/fx-rates";
import { pricesRepository, type StoredClose } from "@/core/db/repositories/prices";
import { securityMasterRepository, type SecurityRow } from "@/core/db/repositories/securities";
import type * as schema from "@/core/db/schema";
import {
  addDays,
  currency,
  dailyValues,
  holdingWeights,
  LedgerError,
  replayLedger,
  summariseValuation,
  type DailyValue,
  type Decimal,
  type LedgerEvent,
  type LedgerResult,
  type PlainDate,
  type ValuationSummary,
} from "@/core/finance";
import { toLedgerEvents } from "./ledger-events";
import { fxLookupFromRates, priceLookupFromCloses } from "./lookups";

/** Any Drizzle Postgres database with Orion's schema (the server pool or a test database). */
export type PortfolioDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;

/** How far back to look for a close or an exchange rate before treating it as missing. */
export const PRICE_LOOKBACK_DAYS = 14;

export interface LedgerProblem {
  /** The transaction the ledger stopped at, when known. */
  transaction: TransactionRow | null;
  message: string;
}

export interface AccountSnapshot {
  account: AccountRow;
  transactionCount: number;
  /** The account's transactions as ledger events, in ledger order; empty when the ledger fails. */
  events: readonly LedgerEvent[];
  /** Null when the ledger cannot be replayed (see `problem`). */
  ledger: LedgerResult | null;
  /** Holdings valued at the last close on or before `asOf`; null when the ledger fails. */
  valuation: DailyValue | null;
  summary: ValuationSummary | null;
  weights: { securityId: string; weight: Decimal }[];
  problem: LedgerProblem | null;
}

export interface PortfolioSnapshot {
  asOf: PlainDate;
  accounts: AccountSnapshot[];
  securities: Map<string, SecurityRow>;
  /** The latest close on or before `asOf` per security, within the lookback window. */
  closes: Map<string, StoredClose>;
  /** Exchange rates used, latest on or before `asOf`, within the lookback window. */
  fxRates: StoredFxRate[];
}

/**
 * The user's accounts with their holdings valued at the latest stored prices.
 * A shared read service: the Dashboard and Portfolio modules both read the
 * portfolio through it. Nothing is written. Several parts of one screen ask for
 * it, so it is worked out once per screen load (React's `cache`; outside a page
 * every call reads afresh). Treat what it returns as read-only.
 */
export const portfolioSnapshot = cache(async (db: PortfolioDatabase, userId: string, asOf: PlainDate): Promise<PortfolioSnapshot> => {
  const repo = portfolioRepository(db, userId);
  const [accounts, transactionsOf] = await Promise.all([repo.listAccounts(), repo.listTransactionsByAccount()]);
  const loaded = accounts.map((account) => ({ account, transactions: transactionsOf.get(account.id) ?? [] }));

  const securityIds = new Set<string>();
  for (const { transactions } of loaded) {
    for (const t of transactions) {
      if (t.securityId) securityIds.add(t.securityId);
      if (t.relatedSecurityId) securityIds.add(t.relatedSecurityId);
    }
  }
  const lookbackFrom = addDays(asOf, -PRICE_LOOKBACK_DAYS);
  const fx = fxRatesRepository(db);
  const [securities, latest, allRates] = await Promise.all([
    securityMasterRepository(db).findByIds([...securityIds]),
    pricesRepository(db).latestCloses([...securityIds], asOf),
    Promise.all([...new Set(accounts.map((a) => currency(a.baseCurrency)))].map((c) => fx.latestRates(c, asOf))),
  ]);
  const closes = new Map([...latest].filter(([, c]) => c.date >= lookbackFrom));
  const fxRates = allRates.flat().filter((r) => r.date >= lookbackFrom);
  const priceLookup = priceLookupFromCloses(closes);
  const fxLookup = fxLookupFromRates(fxRates);

  const snapshots = loaded.map(({ account, transactions }): AccountSnapshot => {
    const base = currency(account.baseCurrency);
    try {
      const events = toLedgerEvents(transactions);
      const ledger = replayLedger(base, events);
      const [valuation] = dailyValues(base, events, [asOf], priceLookup, fxLookup);
      return {
        account,
        transactionCount: transactions.length,
        events,
        ledger,
        valuation: valuation!,
        summary: summariseValuation(base, valuation!),
        weights: holdingWeights(valuation!),
        problem: null,
      };
    } catch (error) {
      if (!(error instanceof LedgerError)) throw error;
      return {
        account,
        transactionCount: transactions.length,
        events: [],
        ledger: null,
        valuation: null,
        summary: null,
        weights: [],
        problem: {
          transaction: transactions.find((t) => t.id === error.eventId) ?? null,
          message: error.message.replace(/^Transaction \S+: /, ""),
        },
      };
    }
  });

  return { asOf, accounts: snapshots, securities, closes, fxRates };
});
