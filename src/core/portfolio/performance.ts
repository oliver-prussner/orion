import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { fxRatesRepository } from "@/core/db/repositories/fx-rates";
import { pricesRepository } from "@/core/db/repositories/prices";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import {
  addDays,
  attributePerformance,
  AttributionError,
  dividendsAndFees,
  dividendsKnown,
  isAfter,
  type Attribution,
  calendarDays,
  currency,
  dailyValues,
  isBefore,
  eventSecurityIds,
  linkedSecurities,
  measurePerformance,
  totalReturnSeries,
  type CurrencyCode,
  type PerformanceOutcome,
  type PlainDate,
} from "@/core/finance";
import { toLedgerEvents } from "./ledger-events";
import { fxLookupFromSeries, priceLookupFromSeries } from "./lookups";
import { PRICE_LOOKBACK_DAYS, type PortfolioDatabase } from "./snapshot";

/** The longest period valued day by day in one request (about 20 years). */
const MAX_DAYS = 7400;

/** One benchmark's stored closes, named for display. */
export interface NamedBenchmark {
  readonly label: string;
  readonly securityId: string;
}

/**
 * The markets every portfolio is compared with, in Australian dollars (D-187):
 * the ASX 200 through the same fund picks are measured against, and the S&P 500
 * through the unhedged iShares fund on the ASX.
 */
export const MARKET_FUNDS = [
  { exchangeCode: "ASX", ticker: "STW", label: "ASX 200 (STW)" },
  { exchangeCode: "ASX", ticker: "IVV", label: "S&P 500 in AUD (IVV)" },
] as const;

/** Those of MARKET_FUNDS that Orion has on its list of securities. */
export async function marketBenchmarks(db: PortfolioDatabase): Promise<NamedBenchmark[]> {
  const found = await securityMasterRepository(db).findActive("ASX", MARKET_FUNDS.map((f) => f.ticker));
  return MARKET_FUNDS.flatMap((f) => {
    const fund = found.get(f.ticker);
    return fund ? [{ label: f.label, securityId: fund.id }] : [];
  });
}

export interface PerformanceReport {
  readonly performance: PerformanceOutcome;
  /** Where the return came from, over the same period; null when there is no measured period. */
  readonly attribution: Attribution | null;
  /** Why attribution is missing, when it is. */
  readonly attributionNote: string | null;
}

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
  return (await accountPerformanceReport(db, userId, accountId, to, { from })).performance;
}

/**
 * accountPerformance plus attribution over the same period: each holding's and
 * sector's gain split into price, currency, dividends and fees, and compared
 * with the account benchmark and any `extraBenchmarks` that have stored prices.
 */
export async function accountPerformanceReport(
  db: PortfolioDatabase,
  userId: string,
  accountId: string,
  to: PlainDate,
  options: { from?: PlainDate; extraBenchmarks?: readonly NamedBenchmark[]; benchmarkLabel?: string } = {},
): Promise<PerformanceReport> {
  const from = options.from;
  const repo = portfolioRepository(db, userId);
  const account = await repo.getAccount(accountId);
  if (!account) throw new Error(`Account ${accountId} not found`);
  const base = currency(account.baseCurrency);
  const events = toLedgerEvents(await repo.listTransactions(accountId));
  const none = { performance: { status: "no_holdings" } as const, attribution: null, attributionNote: null };
  if (events.length === 0) return none;

  // The day before the period is its starting point.
  const firstEvent = events[0]!.date;
  let start = addDays(from ?? firstEvent, -1);
  if (isBefore(start, addDays(firstEvent, -1))) start = addDays(firstEvent, -1);
  if (!isBefore(start, to)) return none;
  const earliest = addDays(to, -MAX_DAYS);
  if (isBefore(start, earliest)) start = earliest;

  const securityIds = eventSecurityIds(events);
  const prices = pricesRepository(db);
  const closes = await prices.closesBetween(securityIds, start, to);
  const foreign = [...new Set(closes.map((c) => c.currency).filter((c) => c !== base))] as CurrencyCode[];
  const rates = await fxRatesRepository(db).ratesBetween(base, foreign, start, to);

  const days = dailyValues(
    base,
    events,
    calendarDays(start, to),
    priceLookupFromSeries(closes, PRICE_LOOKBACK_DAYS),
    fxLookupFromSeries(base, rates, PRICE_LOOKBACK_DAYS),
  );
  const benchmarks: NamedBenchmark[] = [
    ...(account.benchmarkSecurityId ? [{ label: options.benchmarkLabel ?? "Account benchmark", securityId: account.benchmarkSecurityId }] : []),
    ...(options.extraBenchmarks ?? []).filter((b) => b.securityId !== account.benchmarkSecurityId),
  ];
  const benchmarkCloses = await prices.closesBetween(
    benchmarks.map((b) => b.securityId),
    start,
    to,
  );
  const actionsRepo = corporateActionsRepository(db);
  const fundIds = benchmarks.map((b) => b.securityId);
  const fundActions = await actionsRepo.listForSecurities(fundIds);
  const closesOf = (id: string, withDividends = false) => {
    const own = benchmarkCloses.filter((c) => c.securityId === id);
    const currencyOf = own.at(-1)?.currency;
    // One action per type and ex date, in case two providers report it.
    const actions = [...new Map(fundActions.filter((a) => a.securityId === id).map((a) => [`${a.type}:${a.exDate}`, a])).values()];
    return totalReturnSeries(
      own.map((c) => ({ date: c.date, value: c.close })),
      actions.flatMap((a) => (a.type === "split" ? [a] : [])),
      actions.flatMap((a) => (withDividends && a.type === "dividend" && a.currency === currencyOf ? [a] : [])),
    );
  };
  // With no start date asked for, measure over the longest stretch that has prices
  // (the free price plan keeps about a year of history).
  const performance = measurePerformance(days, {
    startAfterGaps: from === undefined,
    benchmarkCloses: account.benchmarkSecurityId ? closesOf(account.benchmarkSecurityId) : undefined,
    linked: linkedSecurities(events),
  });
  if (performance.status !== "ok") return { performance, attribution: null, attributionNote: null };

  const result = performance.result;
  const period = days.filter((d) => !isBefore(d.date, result.from) && !isAfter(d.date, result.to));
  const read = await actionsRepo.readWindows(fundIds);
  const held = [...new Set(period.flatMap((d) => d.holdings.map((h) => h.securityId)))];
  try {
    const { dividends, fees } = dividendsAndFees(base, events, result.from, result.to);
    const attribution = attributePerformance({
      days: period,
      exclude: new Set(result.excluded.map((e) => e.securityId)),
      dividends,
      fees,
      sectors: await sectorsRepository(db, userId).forSecurities(held),
      benchmarks: benchmarks.map((b) => {
        const withDividends = dividendsKnown(read.get(b.securityId), result.from, result.to);
        return { label: b.label, closes: closesOf(b.securityId, withDividends), withDividends };
      }),
    });
    return { performance, attribution, attributionNote: null };
  } catch (error) {
    if (!(error instanceof AttributionError)) throw error;
    return { performance, attribution: null, attributionNote: error.message };
  }
}
