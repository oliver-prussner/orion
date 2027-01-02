import type { DividendEvent, SplitEvent } from "./calibration";
import { daysBetween, isAfter, isBefore, type PlainDate } from "./dates";
import { Decimal } from "./decimal";
import type { Valuation } from "./returns";
import { totalReturnSeries } from "./total-return";

/**
 * One buy or sell, judged on its own (D-195): what the shares have returned from
 * the price of that trade, brokerage counted, against an index fund from the
 * close of the same day. Dividends are put back into both, or left out of both
 * when one side's are not known. Pure.
 */
export interface TradeToJudge {
  readonly side: "buy" | "sell";
  readonly date: PlainDate;
  /** Cost (buy, brokerage added) or proceeds (sell, brokerage taken off) of one share, in the share's currency. */
  readonly perShare: Decimal;
  /** The whole trade in the base currency, brokerage counted the same way. */
  readonly money: Decimal;
}

export interface PriceRecord {
  /** Closes in any order. */
  readonly closes: readonly Valuation[];
  readonly splits: readonly SplitEvent[];
  readonly dividends: readonly DividendEvent[];
}

export type TradeResult =
  | {
      readonly status: "measured";
      readonly to: PlainDate;
      readonly days: number;
      /** What the shares returned after the trade, in the base currency. */
      readonly shares: Decimal;
      readonly index: Decimal;
      /** In the base currency: what the trade has gained (or cost, when negative) against the index so far. */
      readonly ahead: Decimal;
      readonly withDividends: boolean;
    }
  | { readonly status: "not_measured"; readonly why: "too_new" | "no_price" | "no_index_price" | "no_rate" };

/** A close this much older than the day asked for is too old to stand in for it. */
const MAX_GAP_DAYS = 7;

function lastUpTo(rows: readonly Valuation[], date: PlainDate): Valuation | null {
  let best: Valuation | null = null;
  for (const row of rows) if (!isAfter(row.date, date) && (!best || isAfter(row.date, best.date))) best = row;
  return best && daysBetween(best.date, date) <= MAX_GAP_DAYS ? best : null;
}

export function judgeTrade(input: {
  readonly trade: TradeToJudge;
  readonly today: PlainDate;
  readonly shares: PriceRecord;
  readonly index: PriceRecord;
  /** Both sides' dividends are known since the trade. */
  readonly withDividends: boolean;
  /** Base currency for one unit of the share's currency on a day; null when not known. */
  readonly rate: (date: PlainDate) => Decimal | null;
}): TradeResult {
  const { trade, today, withDividends } = input;
  const newest = input.shares.closes.reduce<PlainDate | null>((d, c) => (!isAfter(c.date, today) && (!d || isAfter(c.date, d)) ? c.date : d), null);
  if (!newest || daysBetween(newest, today) > 30) return { status: "not_measured", why: "no_price" };
  // Both sides end on the same day: the newest the index also has.
  const indexCloses = input.index.closes.filter((c) => !isAfter(c.date, newest));
  const indexEnd = lastUpTo(indexCloses, newest);
  const indexStart = lastUpTo(indexCloses, trade.date);
  if (!indexEnd || !indexStart || !indexStart.value.greaterThan(0)) return { status: "not_measured", why: "no_index_price" };
  const to = indexEnd.date;
  if (!isAfter(to, trade.date)) return { status: "not_measured", why: "too_new" };

  const dividends = (record: PriceRecord) => (withDividends ? record.dividends : []);
  const after = input.shares.closes.filter((c) => isAfter(c.date, trade.date) && !isAfter(c.date, to));
  if (after.length === 0) return { status: "not_measured", why: "no_price" };
  const own = totalReturnSeries([{ date: trade.date, value: trade.perShare }, ...after], input.shares.splits, dividends(input.shares));
  const fund = totalReturnSeries(indexCloses.filter((c) => !isBefore(c.date, indexStart.date)), input.index.splits, dividends(input.index));

  const [rateThen, rateNow] = [input.rate(trade.date), input.rate(to)];
  if (!rateThen || !rateNow || !rateThen.greaterThan(0)) return { status: "not_measured", why: "no_rate" };
  const shares = own.at(-1)!.value.times(rateNow).dividedBy(trade.perShare.times(rateThen)).minus(1);
  const index = fund.at(-1)!.value.dividedBy(fund[0]!.value).minus(1);
  const gap = trade.money.times(shares.minus(index));
  return { status: "measured", to, days: daysBetween(trade.date, to), shares, index, ahead: trade.side === "buy" ? gap : gap.negated(), withDividends };
}

/** With fewer judged trades than this, luck explains the count as well as skill does. */
export const TRADES_TO_JUDGE_SKILL = 30;

export interface TradesSummary {
  readonly judged: number;
  readonly better: number;
  readonly ahead: Decimal;
}

/** How many of the measured trades did better than the index, and by how much altogether. */
export function summariseTrades(results: readonly TradeResult[]): TradesSummary {
  const measured = results.flatMap((r) => (r.status === "measured" ? [r] : []));
  return { judged: measured.length, better: measured.filter((r) => r.ahead.greaterThan(0)).length, ahead: measured.reduce((s, r) => s.plus(r.ahead), new Decimal(0)) };
}
