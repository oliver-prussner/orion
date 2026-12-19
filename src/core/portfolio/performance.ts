import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { fxRatesRepository } from "@/core/db/repositories/fx-rates";
import { pricesRepository } from "@/core/db/repositories/prices";
import {
  addDays,
  calendarDays,
  currency,
  dailyValues,
  isBefore,
  linkedSecurities,
  measurePerformance,
  type CurrencyCode,
  type PerformanceOutcome,
  type PlainDate,
} from "@/core/finance";
import { toLedgerEvents } from "./ledger-events";
import { fxLookupFromSeries, priceLookupFromSeries } from "./lookups";
import { PRICE_LOOKBACK_DAYS, type PortfolioDatabase } from "./snapshot";

/** The longest period valued day by day in one request (about 20 years). */
const MAX_DAYS = 7400;

/**
 * Performance of one account's holdings from `from` (or the first transaction)
 * to `to`, valued every calendar day at the last stored close. Read only.
 * Throws LedgerError when the transactions cannot be replayed; callers already
 * show that problem for the account.
 */
export async function accountPerformance(
  db: PortfolioDatabase,
  userId: string,
  accountId: string,
  to: PlainDate,
  from?: PlainDate,
): Promise<PerformanceOutcome> {
  const repo = portfolioRepository(db, userId);
  const account = await repo.getAccount(accountId);
  if (!account) throw new Error(`Account ${accountId} not found`);
  const base = currency(account.baseCurrency);
  const events = toLedgerEvents(await repo.listTransactions(accountId));
  if (events.length === 0) return { status: "no_holdings" };

  // The day before the period is its starting point.
  const firstEvent = events[0]!.date;
  let start = addDays(from ?? firstEvent, -1);
  if (isBefore(start, addDays(firstEvent, -1))) start = addDays(firstEvent, -1);
  if (!isBefore(start, to)) return { status: "no_holdings" };
  const earliest = addDays(to, -MAX_DAYS);
  if (isBefore(start, earliest)) start = earliest;

  const securityIds = [...new Set(events.flatMap((e) => ("securityId" in e && e.securityId ? [e.securityId] : [])))];
  const closes = await pricesRepository(db).closesBetween(securityIds, start, to);
  const foreign = [...new Set(closes.map((c) => c.currency).filter((c) => c !== base))] as CurrencyCode[];
  const rates = await fxRatesRepository(db).ratesBetween(base, foreign, start, to);

  const days = dailyValues(
    base,
    events,
    calendarDays(start, to),
    priceLookupFromSeries(closes, PRICE_LOOKBACK_DAYS),
    fxLookupFromSeries(base, rates, PRICE_LOOKBACK_DAYS),
  );
  const benchmarkCloses = account.benchmarkSecurityId
    ? (await pricesRepository(db).closesBetween([account.benchmarkSecurityId], start, to)).map((c) => ({ date: c.date, value: c.close }))
    : undefined;
  // With no start date asked for, measure over the longest stretch that has prices
  // (the free price plan keeps about a year of history).
  return measurePerformance(days, { startAfterGaps: from === undefined, benchmarkCloses, linked: linkedSecurities(events) });
}
