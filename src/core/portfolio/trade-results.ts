import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { fxRatesRepository } from "@/core/db/repositories/fx-rates";
import { pricesRepository } from "@/core/db/repositories/prices";
import { addDays, currency, daysBetween, dividendsKnown, isAfter, isBefore, judgeTrade, type CurrencyCode, type Decimal, type LedgerEvent, type PlainDate, type PriceRecord, type TradeResult } from "@/core/finance";
import { fxLookupFromSeries } from "./lookups";
import type { NamedBenchmark } from "./performance";
import { PRICE_LOOKBACK_DAYS, type PortfolioDatabase } from "./snapshot";

export interface JudgedTrade {
  readonly id: string;
  readonly securityId: string;
  readonly side: "buy" | "sell";
  readonly date: PlainDate;
  /** In the account's currency, brokerage counted. */
  readonly money: Decimal;
  readonly result: TradeResult;
}

interface DayTrade {
  readonly securityId: string;
  readonly side: "buy" | "sell";
  readonly date: PlainDate;
  readonly currency: CurrencyCode;
  readonly quantity: Decimal;
  readonly local: Decimal;
  readonly base: Decimal;
}

/** One order often fills in parts: same share, side and day count as one trade. */
function byDay(base: CurrencyCode, events: readonly LedgerEvent[]): DayTrade[] {
  const days = new Map<string, DayTrade>();
  for (const e of events) {
    if (e.type !== "buy" && e.type !== "sell") continue;
    const local = e.type === "buy" ? e.amount.amount.plus(e.fees.amount) : e.amount.amount.minus(e.fees.amount);
    const rate = e.amount.currency === base ? null : e.fxRate;
    if (rate === undefined) continue;
    const key = [e.securityId, e.type, e.date, e.amount.currency].join("|");
    const was = days.get(key);
    const inBase = rate ? local.times(rate) : local;
    days.set(key, {
      securityId: e.securityId,
      side: e.type,
      date: e.date,
      currency: e.amount.currency,
      quantity: was ? was.quantity.plus(e.quantity) : e.quantity,
      local: was ? was.local.plus(local) : local,
      base: was ? was.base.plus(inBase) : inBase,
    });
  }
  return [...days.values()];
}

/**
 * Every buy and sell of one account against an index fund since that day,
 * newest first (D-195). Read only. A buy is judged as if its shares were all
 * kept, so a later sale does not change it; the sale is judged by itself.
 */
export async function tradeResults(db: PortfolioDatabase, account: { readonly baseCurrency: string }, events: readonly LedgerEvent[], today: PlainDate, index: NamedBenchmark): Promise<JudgedTrade[]> {
  const base = currency(account.baseCurrency);
  const trades = byDay(base, events).filter((t) => !isAfter(t.date, today) && t.quantity.greaterThan(0) && t.local.greaterThan(0));
  if (trades.length === 0) return [];
  const first = trades.reduce((d, t) => (isBefore(t.date, d) ? t.date : d), today);
  const ids = [...new Set([index.securityId, ...trades.map((t) => t.securityId)])];
  const actions = corporateActionsRepository(db);
  const from = addDays(first, -PRICE_LOOKBACK_DAYS);
  const foreign = [...new Set(trades.map((t) => t.currency).filter((c) => c !== base))];
  const [closes, stored, windows, rates] = await Promise.all([
    pricesRepository(db).closesBetween(ids, from, today),
    actions.listForSecurities(ids),
    actions.readWindows(ids),
    fxRatesRepository(db).ratesBetween(base, foreign, from, today),
  ]);
  const fx = fxLookupFromSeries(base, rates, PRICE_LOOKBACK_DAYS);

  const recordOf = (id: string, inCurrency: CurrencyCode): PriceRecord => {
    const own = closes.filter((c) => c.securityId === id && c.currency === inCurrency);
    // One action per type and ex date, in case two providers report it.
    const known = [...new Map(stored.filter((a) => a.securityId === id).map((a) => [`${a.type}:${a.exDate}`, a])).values()];
    const splits = known.flatMap((a) => (a.type === "split" ? [a] : []));
    // ollie's own ledger also holds splits, some from before the free price data begins; its date can be a few days off.
    const typed = events.flatMap((e) => (e.type === "split" && e.securityId === id && !splits.some((s) => Math.abs(daysBetween(s.exDate, e.date)) <= 14) ? [{ exDate: e.date, from: e.from, to: e.to }] : []));
    return {
      closes: own.map((c) => ({ date: c.date, value: c.close })),
      splits: [...splits, ...typed],
      dividends: known.flatMap((a) => (a.type === "dividend" && a.currency === inCurrency ? [a] : [])),
    };
  };
  const indexRecord = recordOf(index.securityId, base);

  return trades
    .map((t): JudgedTrade => {
      const known = (id: string) => dividendsKnown(windows.get(id), t.date, today);
      const result = judgeTrade({
        trade: { side: t.side, date: t.date, perShare: t.local.dividedBy(t.quantity), money: t.base },
        today,
        shares: recordOf(t.securityId, t.currency),
        index: indexRecord,
        withDividends: known(t.securityId) && known(index.securityId),
        rate: (date) => (date === t.date ? t.base.dividedBy(t.local) : fx(t.currency, base, date)),
      });
      return { id: `${t.securityId}-${t.side}-${t.date}-${t.currency}`, securityId: t.securityId, side: t.side, date: t.date, money: t.base, result };
    })
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}
