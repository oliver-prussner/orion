import { addDays, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { median } from "./prescreen-backtest";

/**
 * Share returns for the discovery backtest (D-048): did the pre-screen's top
 * tenth beat the rest and the market after the screen? Prices are monthly
 * closes adjusted for dividends and splits, so a change is a total return in
 * US dollars. Survivorship: companies are matched to tickers from SEC's
 * current list, so companies that were taken over, went bust or delisted since
 * are missing from both cohorts (counted as "no ticker today"); companies that
 * stopped trading before the end of a holding period have no return for it.
 * Both make returns look better than an investor would have had.
 */

export interface PricePoint {
  readonly date: PlainDate;
  readonly adjClose: Decimal;
}

/** A close at most this many days before a date counts as the price on it (month ends, holidays). */
export const MAX_PRICE_GAP_DAYS = 10;

/** Last adjusted close on or before `date`, within MAX_PRICE_GAP_DAYS; null otherwise. Rows sorted oldest first. */
export function closeOn(rows: readonly PricePoint[], date: PlainDate): Decimal | null {
  const earliest = addDays(date, -MAX_PRICE_GAP_DAYS);
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const r = rows[i]!;
    if (r.date > date) continue;
    return r.date >= earliest ? r.adjClose : null;
  }
  return null;
}

/** Total return from one date to another, or null when either price is missing. */
export function periodReturn(rows: readonly PricePoint[], from: PlainDate, to: PlainDate): Decimal | null {
  const a = closeOn(rows, from);
  const b = closeOn(rows, to);
  return a && b ? b.dividedBy(a).minus(1) : null;
}

/** Small deterministic hash, so the "rest" sample is the same on every run. */
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * Which companies to price: the first `perCohort` of the top tenth (best
 * ranked first) and a fixed pseudo-random `perCohort` of the rest. Only
 * companies with a ticker today can be priced, so both are drawn from those.
 */
export function returnSample(ranked: readonly string[], topCount: number, hasTicker: (cik: string) => boolean, perCohort: number, seed: string): { top: string[]; rest: string[] } {
  const top = ranked.slice(0, topCount).filter(hasTicker).slice(0, perCohort);
  const rest = ranked
    .slice(topCount)
    .filter(hasTicker)
    .map((cik) => ({ cik, key: hash(`${seed}:${cik}`) }))
    .sort((a, b) => a.key - b.key || a.cik.localeCompare(b.cik))
    .slice(0, perCohort)
    .map((x) => x.cik);
  return { top, rest };
}

export interface HorizonOutcome {
  /** Companies with a price at the start and the end. */
  readonly priced: number;
  readonly medianReturn: Decimal | null;
  readonly meanReturn: Decimal | null;
  /** Share of priced companies that beat the benchmark over the same dates. */
  readonly beatBenchmark: Decimal | null;
  readonly benchmarkReturn: Decimal | null;
}

export interface CohortReturns {
  readonly sampled: number;
  readonly oneYear: HorizonOutcome;
  readonly twoYear: HorizonOutcome;
}

function horizon(series: readonly (readonly PricePoint[])[], benchmark: readonly PricePoint[], from: PlainDate, to: PlainDate): HorizonOutcome {
  const bench = periodReturn(benchmark, from, to);
  const returns = series.map((rows) => periodReturn(rows, from, to)).filter((r): r is Decimal => r !== null);
  const mean = returns.length === 0 ? null : returns.reduce((s, r) => s.plus(r), toDecimal(0)).dividedBy(returns.length);
  return {
    priced: returns.length,
    medianReturn: median(returns),
    meanReturn: mean,
    beatBenchmark: returns.length === 0 || bench === null ? null : toDecimal(returns.filter((r) => r.greaterThan(bench)).length).dividedBy(returns.length),
    benchmarkReturn: bench,
  };
}

/** Year-end prices: buy at `from`, hold one and two years. */
export function cohortReturns(series: readonly (readonly PricePoint[])[], benchmark: readonly PricePoint[], from: PlainDate, oneYear: PlainDate, twoYear: PlainDate): CohortReturns {
  return { sampled: series.length, oneYear: horizon(series, benchmark, from, oneYear), twoYear: horizon(series, benchmark, from, twoYear) };
}

/** Plain-text log lines: aggregates only, never a company (the job log is public). */
export function returnReport(label: string, c: CohortReturns): string {
  const pct = (d: Decimal | null) => (d === null ? "n/a" : `${d.times(100).toFixed(1)}%`);
  const h = (name: string, o: HorizonOutcome) =>
    `${name}: ${o.priced} priced, median ${pct(o.medianReturn)}, mean ${pct(o.meanReturn)}, beat market ${pct(o.beatBenchmark)} (market ${pct(o.benchmarkReturn)})`;
  return `  ${label} (${c.sampled} sampled): ${h("1y", c.oneYear)}; ${h("2y", c.twoYear)}`;
}

export interface Holding {
  readonly rows: readonly PricePoint[];
  readonly buy: PlainDate;
  readonly oneYear: PlainDate;
  readonly twoYear: PlainDate;
}

export interface PooledHorizon {
  readonly priced: number;
  readonly medianReturn: Decimal | null;
  /** Median of (company return less the market's over the same dates). */
  readonly medianExcess: Decimal | null;
  readonly beatBenchmark: Decimal | null;
}

/** Holdings bought in different years, each measured against the market over its own dates. */
export function pooledReturns(holdings: readonly Holding[], benchmark: readonly PricePoint[]): { oneYear: PooledHorizon; twoYear: PooledHorizon } {
  const pool = (end: (h: Holding) => PlainDate): PooledHorizon => {
    const returns: Decimal[] = [];
    const excess: Decimal[] = [];
    for (const h of holdings) {
      const r = periodReturn(h.rows, h.buy, end(h));
      const m = periodReturn(benchmark, h.buy, end(h));
      if (r === null || m === null) continue;
      returns.push(r);
      excess.push(r.minus(m));
    }
    return {
      priced: returns.length,
      medianReturn: median(returns),
      medianExcess: median(excess),
      beatBenchmark: excess.length === 0 ? null : toDecimal(excess.filter((e) => e.greaterThan(0)).length).dividedBy(excess.length),
    };
  };
  return { oneYear: pool((h) => h.oneYear), twoYear: pool((h) => h.twoYear) };
}

export function pooledReport(label: string, p: { oneYear: PooledHorizon; twoYear: PooledHorizon }): string {
  const pct = (d: Decimal | null) => (d === null ? "n/a" : `${d.times(100).toFixed(1)}%`);
  const h = (name: string, o: PooledHorizon) => `${name}: ${o.priced} priced, median ${pct(o.medianReturn)}, median vs market ${pct(o.medianExcess)}, beat market ${pct(o.beatBenchmark)}`;
  return `  ${label}: ${h("1y", p.oneYear)}; ${h("2y", p.twoYear)}`;
}
