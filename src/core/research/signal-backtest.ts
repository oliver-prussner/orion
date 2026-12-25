import { addMonths, Decimal, OUTLOOK_HORIZONS_MONTHS, plainDate, toDecimal, type OutlookHorizon } from "@/core/finance";
import { dayToDate, epochDay, type EpochDay, type FailsPrice } from "@/core/marketdata";

/**
 * Tests a signal rule on the past (D-059): what a share did against the index
 * fund after each time the rule would have fired, measured the way live signals
 * are (first close after the filing, then 1, 3, 6 and 12 months), beside what
 * the average US share did over the same months. Pure; prices are SEC's
 * fails-to-deliver closes (sec-fails-prices.ts). Dividends are left out for the
 * share and the fund alike.
 */

/** A price this many days from the wanted date still counts. */
export const BACKTEST_PRICE_WINDOW_DAYS = 10;
/** Shares below a dollar are left out: exchanges delist them and their prices are mostly spread. */
export const BACKTEST_MIN_PRICE = 10_000; // ten-thousandths of a dollar
/** One company counts once per rule in this many days, so one episode isn't counted as many. */
export const BACKTEST_REPEAT_DAYS = 90;
/** A new CUSIP under the same ticker within this many days is the same company after a reverse split or a rename. */
const LINK_DAYS = 30;
/** Share splits change the price to one part in this many. */
const SPLITS = [2, 3, 4, 5, 6, 7, 8, 10, 15, 20, 25, 50];
/** Only a share this dear is assumed to split; a cheaper one that halves has fallen. */
const SPLIT_MIN_PRICE = 200_000;

interface RawSeries {
  readonly days: number[];
  readonly prices: number[];
  /** First and last day each ticker was used. */
  readonly symbols: Map<string, { first: EpochDay; last: EpochDay }>;
}

/** One company's prices, oldest first, across CUSIP changes. */
export interface PriceSeries {
  readonly days: readonly number[];
  readonly prices: readonly number[];
  /** From this position on, prices are multiplied so a split isn't a gain or loss. */
  readonly breaks: readonly { readonly at: number; readonly multiplier: Decimal }[];
}

/** Collects price rows (any order within a file, files oldest first) for the tickers asked for, and follows each CUSIP through ticker changes. */
export class PriceBook {
  private readonly raw = new Map<string, RawSeries>();
  private readonly byCusip = new Map<string, PriceSeries>();
  private readonly bySymbol = new Map<string, { cusip: string; first: EpochDay; last: EpochDay }[]>();
  private built = false;
  splits = 0;
  links = 0;
  glitches = 0;

  constructor(private readonly wanted: ReadonlySet<string>) {}

  add(row: FailsPrice): void {
    let s = this.raw.get(row.cusip);
    if (!s) {
      if (!this.wanted.has(row.symbol)) return;
      s = { days: [], prices: [], symbols: new Map() };
      this.raw.set(row.cusip, s);
    }
    s.days.push(row.day);
    s.prices.push(row.price);
    const used = s.symbols.get(row.symbol);
    if (used) {
      used.first = Math.min(used.first, row.day);
      used.last = Math.max(used.last, row.day);
    } else s.symbols.set(row.symbol, { first: row.day, last: row.day });
  }

  /** Sorts, cleans and links everything added. Call once, after the last row. */
  build(): void {
    const clean = new Map<string, { days: number[]; prices: number[] }>();
    for (const [cusip, s] of this.raw) {
      const order = s.days.map((_, i) => i).sort((a, b) => s.days[a]! - s.days[b]!);
      const days: number[] = [];
      const prices: number[] = [];
      for (const i of order) {
        if (days.at(-1) === s.days[i]) continue;
        days.push(s.days[i]!);
        prices.push(s.prices[i]!);
      }
      const keep = prices.map((p, i) => !isGlitch(prices[i - 1], p, prices[i + 1]));
      this.glitches += keep.filter((k) => !k).length;
      clean.set(cusip, { days: days.filter((_, i) => keep[i]), prices: prices.filter((_, i) => keep[i]) });
      for (const [symbol, used] of s.symbols) this.bySymbol.set(symbol, [...(this.bySymbol.get(symbol) ?? []), { cusip, ...used }]);
    }
    // The CUSIP that took over a ticker soon after another's last price.
    const next = new Map<string, string>();
    for (const list of this.bySymbol.values()) {
      list.sort((a, b) => a.first - b.first);
      for (let i = 0; i + 1 < list.length; i += 1) {
        const [a, b] = [list[i]!, list[i + 1]!];
        const end = clean.get(a.cusip)!.days.at(-1)!;
        if (a.last === end && b.first > end && b.first - end <= LINK_DAYS && !next.has(a.cusip)) next.set(a.cusip, b.cusip);
      }
    }
    for (const cusip of clean.keys()) {
      const days: number[] = [];
      const prices: number[] = [];
      const breaks: { at: number; multiplier: Decimal }[] = [];
      const seen = new Set<string>();
      for (let c: string | undefined = cusip; c && !seen.has(c); c = next.get(c)) {
        seen.add(c);
        const part = clean.get(c)!;
        for (let i = 0; i < part.days.length; i += 1) {
          const day = part.days[i]!;
          const last = days.at(-1);
          if (last !== undefined && day <= last) continue;
          const price = part.prices[i]!;
          const before = prices.at(-1);
          if (before !== undefined && (i === 0 ? price > before * 1.5 : isSplit(before, price, day - last!))) {
            breaks.push({ at: prices.length, multiplier: toDecimal(before).dividedBy(price) });
            if (c === cusip) this.splits += 1;
          }
          days.push(day);
          prices.push(price);
        }
      }
      if (seen.size > 1) this.links += 1;
      this.byCusip.set(cusip, { days, prices, breaks });
    }
    this.raw.clear();
    this.built = true;
  }

  /** The series that used a ticker around a day; null when none did. */
  find(symbol: string, day: EpochDay): PriceSeries | null {
    if (!this.built) throw new Error("Build the price book first.");
    const hit = (this.bySymbol.get(symbol) ?? []).filter((u) => u.first <= day + BACKTEST_PRICE_WINDOW_DAYS && u.last > day).sort((a, b) => b.first - a.first)[0];
    return hit ? this.byCusip.get(hit.cusip)! : null;
  }

  get size(): number {
    return this.byCusip.size;
  }
}

/** A price five times off both the one before and the one after. */
function isGlitch(before: number | undefined, price: number, after: number | undefined): boolean {
  if (before === undefined || after === undefined) return false;
  return (price > before * 5 && price > after * 5) || (price * 5 < before && price * 5 < after);
}

function isSplit(before: number, price: number, gapDays: number): boolean {
  if (before < SPLIT_MIN_PRICE || gapDays > BACKTEST_PRICE_WINDOW_DAYS) return false;
  return SPLITS.some((n) => Math.abs((price * n) / before - 1) <= 0.02);
}

/** Position of the last day on or before `day`; -1 when there is none. */
export function lastOnOrBefore(days: readonly number[], day: EpochDay): number {
  let [lo, hi] = [0, days.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (days[mid]! <= day) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** Price change between two positions as a fraction, with splits taken out. */
export function changeBetween(s: PriceSeries, from: number, to: number): Decimal {
  const adjust = s.breaks.reduce((m, b) => (b.at > from && b.at <= to ? m.times(b.multiplier) : m), toDecimal(1));
  return toDecimal(s.prices[to]!).times(adjust).dividedBy(s.prices[from]!).minus(1);
}

export type BacktestResult =
  | { readonly status: "done"; readonly excess: Decimal; /** The share stopped being priced before the end; its last price was kept. */ readonly ended: boolean }
  | { readonly status: "no_price" };

/** First position after `day` inside the window, when the price is at least a dollar. */
export function entryAfter(s: PriceSeries, day: EpochDay): number | null {
  const i = lastOnOrBefore(s.days, day) + 1;
  return i < s.days.length && s.days[i]! - day <= BACKTEST_PRICE_WINDOW_DAYS && s.prices[i]! >= BACKTEST_MIN_PRICE ? i : null;
}

/** The share's return less the index fund's, from the first close after `day` for `months`. */
export function excessReturn(s: PriceSeries, index: PriceSeries, day: EpochDay, months: OutlookHorizon): BacktestResult {
  const from = entryAfter(s, day);
  if (from === null) return { status: "no_price" };
  const start = s.days[from]!;
  const due = epochDay(addMonths(plainDate(dayToDate(start)), months));
  let to = lastOnOrBefore(s.days, due);
  let end = due;
  let ended = false;
  if (due - s.days[to]! > BACKTEST_PRICE_WINDOW_DAYS) {
    if (to === s.days.length - 1) ended = true;
    else if (s.days[to + 1]! - due <= BACKTEST_PRICE_WINDOW_DAYS) {
      to += 1;
      end = s.days[to]!;
    } else return { status: "no_price" };
  }
  const [a, b] = [lastOnOrBefore(index.days, start), lastOnOrBefore(index.days, end)];
  if (a < 0 || start - index.days[a]! > BACKTEST_PRICE_WINDOW_DAYS || end - index.days[b]! > BACKTEST_PRICE_WINDOW_DAYS) return { status: "no_price" };
  return { status: "done", excess: changeBetween(s, from, to).minus(changeBetween(index, a, b)), ended };
}

/** Company size when the news came out, by market value in US dollars. Small companies behave unlike large ones. */
export const SIZE_BANDS = [
  { band: "small", from: "0", label: "under US$300 million" },
  { band: "medium", from: "300000000", label: "US$300 million to US$2 billion" },
  { band: "large", from: "2000000000", label: "US$2 billion or more" },
] as const;
export type SizeBand = (typeof SIZE_BANDS)[number]["band"];

export function sizeBand(marketValueUsd: Decimal): SizeBand {
  return [...SIZE_BANDS].reverse().find((b) => marketValueUsd.gte(b.from))?.band ?? "small";
}

export interface BacktestEvent {
  /** The company, for leaving out repeats. */
  readonly company: string;
  readonly symbol: string;
  /** Null when its size at the time isn't known. */
  readonly size: SizeBand | null;
  /** Day the news was public. */
  readonly day: EpochDay;
}

/** Oldest first, one per company in BACKTEST_REPEAT_DAYS. */
export function withoutRepeats<T extends { readonly company: string; readonly day: EpochDay }>(events: readonly T[]): T[] {
  const last = new Map<string, EpochDay>();
  return [...events]
    .sort((a, b) => a.day - b.day)
    .filter((e) => {
      const before = last.get(e.company);
      if (before !== undefined && e.day - before < BACKTEST_REPEAT_DAYS) return false;
      last.set(e.company, e.day);
      return true;
    });
}

/** What the average US share did against the fund from the start of one month. */
export interface MonthAverage {
  readonly mean: Decimal;
  readonly count: number;
}

export interface BacktestSummary {
  readonly months: OutlookHorizon;
  readonly measured: number;
  readonly noPrice: number;
  /** Of those measured, how many stopped being priced before the end. */
  readonly ended: number;
  readonly mean: Decimal;
  readonly median: Decimal;
  /** Share that beat the index fund. */
  readonly beat: Decimal;
  readonly low50: Decimal;
  readonly high50: Decimal;
  readonly low80: Decimal;
  readonly high80: Decimal;
  /** Mean less what the average share of the same size did in the same months. */
  readonly meanOverAverageShare: Decimal | null;
  /** Standard error of `mean`, treating each calendar year as one observation group. */
  readonly standardError: Decimal | null;
  /** Standard error of `meanOverAverageShare`, the same way. */
  readonly standardErrorOverAverageShare: Decimal | null;
}

const sum = (xs: readonly Decimal[]) => xs.reduce((s, x) => s.plus(x), toDecimal(0));

/** Value a share `p` of the sorted list lies below, between neighbours in proportion. */
export function quantile(sorted: readonly Decimal[], p: string): Decimal {
  const at = toDecimal(p).times(sorted.length - 1);
  const i = at.floor().toNumber();
  const low = sorted[i]!;
  return low.plus((sorted[i + 1] ?? low).minus(low).times(at.minus(i)));
}

/**
 * Standard error of a mean whose results move together within a group (here a
 * calendar year): shares bought in the same year share its market.
 */
export function clusteredError(values: readonly { readonly value: Decimal; readonly group: string }[]): Decimal | null {
  const groups = new Map<string, Decimal>();
  const mean = sum(values.map((v) => v.value)).dividedBy(values.length || 1);
  for (const v of values) groups.set(v.group, (groups.get(v.group) ?? toDecimal(0)).plus(v.value.minus(mean)));
  const g = groups.size;
  if (g < 2) return null;
  return sum([...groups.values()].map((d) => d.pow(2)))
    .times(g)
    .dividedBy(g - 1)
    .sqrt()
    .dividedBy(values.length);
}

const monthOf = (day: EpochDay) => dayToDate(day).slice(0, 7);

const averageKey = (month: string, months: OutlookHorizon, size: SizeBand | null) => `${month}|${months}|${size ?? "all"}`;

/** Average excess of the shares listed at the start of one month (`YYYY-MM`), all together and by size, bought then. */
export function averageShare(index: PriceSeries, month: string, listed: readonly { readonly series: PriceSeries; readonly size: SizeBand | null }[]): Map<string, MonthAverage> {
  const day = epochDay(`${month}-01`) - 1;
  const totals = new Map<string, { total: Decimal; count: number }>();
  for (const { series, size } of listed) {
    for (const h of OUTLOOK_HORIZONS_MONTHS) {
      const r = excessReturn(series, index, day, h);
      if (r.status !== "done") continue;
      for (const group of size ? [size, null] : [null]) {
        const key = averageKey(month, h, group);
        const t = totals.get(key) ?? { total: toDecimal(0), count: 0 };
        totals.set(key, { total: t.total.plus(r.excess), count: t.count + 1 });
      }
    }
  }
  return new Map([...totals].map(([k, t]) => [k, { mean: t.total.dividedBy(t.count), count: t.count }]));
}

/** Summary per horizon; null for a horizon with nothing measured. */
export function summariseBacktest(events: readonly BacktestEvent[], book: PriceBook, index: PriceSeries, average: ReadonlyMap<string, MonthAverage>): BacktestSummary[] {
  return OUTLOOK_HORIZONS_MONTHS.flatMap((months): BacktestSummary[] => {
    const results: { value: Decimal; group: string; over: Decimal | null }[] = [];
    let [noPrice, ended] = [0, 0];
    for (const e of events) {
      const series = book.find(e.symbol, e.day);
      const r = series ? excessReturn(series, index, e.day, months) : ({ status: "no_price" } as const);
      if (r.status !== "done") {
        noPrice += 1;
        continue;
      }
      if (r.ended) ended += 1;
      // Against shares of its own size, or all of them when its size isn't known.
      const usual = average.get(averageKey(monthOf(e.day), months, e.size));
      results.push({ value: r.excess, group: dayToDate(e.day).slice(0, 4), over: usual ? r.excess.minus(usual.mean) : null });
    }
    if (results.length === 0) return [];
    const sorted = results.map((r) => r.value).sort((a, b) => a.comparedTo(b));
    const over = results.flatMap((r) => (r.over ? [{ value: r.over, group: r.group }] : []));
    return [
      {
        months,
        measured: results.length,
        noPrice,
        ended,
        mean: sum(sorted).dividedBy(sorted.length),
        median: quantile(sorted, "0.5"),
        beat: toDecimal(sorted.filter((x) => x.greaterThan(0)).length).dividedBy(sorted.length),
        low50: quantile(sorted, "0.25"),
        high50: quantile(sorted, "0.75"),
        low80: quantile(sorted, "0.1"),
        high80: quantile(sorted, "0.9"),
        meanOverAverageShare: over.length > 0 ? sum(over.map((o) => o.value)).dividedBy(over.length) : null,
        standardError: clusteredError(results),
        standardErrorOverAverageShare: over.length > 0 ? clusteredError(over) : null,
      },
    ];
  });
}
