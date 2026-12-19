/**
 * Share-return backtest of the discovery pre-screen (D-048): buys the
 * pre-screen's top tenth and a fixed sample of the rest at the screen date
 * (31 December of the year after the figures, when every annual report is
 * out) and compares 1- and 2-year total returns with the market (SPY).
 *
 * Prices: Tiingo monthly closes adjusted for dividends and splits (free
 * account, personal use, 500 tickers a month, about 50 requests an hour), so
 * the run is paced and sampled. Prices are kept in memory only: never cached
 * or uploaded, because this repository is public. Skipped unless RUN_RETURNS
 * and TIINGO_API_KEY are set; the "Backtest" workflow runs it by hand.
 * Prints aggregates only, never a company.
 */
import { describe, expect, it } from "vitest";
import { plainDate, type PlainDate } from "@/core/finance";
import { fetchSecListings, fetchTiingoMonthly, InMemoryRawResponseStore, ProviderError } from "@/core/marketdata";
import { backtestYear } from "@/core/research/prescreen-backtest";
import { cohortReturns, pooledReport, pooledReturns, returnReport, returnSample, type PricePoint } from "@/core/research/return-backtest";
import { figuresFor, userAgent } from "./sec-frames";

const BASE_YEARS = [2016, 2017, 2018, 2019, 2020, 2021];
/** Companies priced per cohort per base year. */
const PER_COHORT = Number(process.env.RETURNS_PER_COHORT || 20);
/** Stay under the free plan's 500 different tickers a month, with room for other use. */
const MAX_TICKERS = 240;
/** About 48 requests an hour, under the free plan's hourly limit. */
const PAUSE_MS = 75_000;
/** Stop fetching after this long and report what was priced (the job times out at 6 hours). */
const FETCH_BUDGET_MS = 5 * 60 * 60 * 1000;
const BENCHMARK = "SPY";

describe.skipIf(!process.env.RUN_RETURNS || !process.env.TIINGO_API_KEY)("discovery pre-screen share returns (Tiingo)", () => {
  it("compares 1- and 2-year returns of the top tenth with the rest and the market", { timeout: 6 * 60 * 60 * 1000 }, async () => {
    const apiKey = process.env.TIINGO_API_KEY!;
    const years = [...new Set(BASE_YEARS.flatMap((y) => [y - 1, y]))].sort();
    const figures = await figuresFor(years);
    const results = BASE_YEARS.map((y) => backtestYear(figures, y, plainDate(`${y + 1}-12-31`)));

    // Tickers from SEC's current list: companies gone since cannot be priced (survivorship).
    const listings = (await fetchSecListings({ store: new InMemoryRawResponseStore(), userAgent })).data;
    const tickerOf = new Map<string, string>();
    for (const l of listings) if (l.exchange !== "OTC" && !tickerOf.has(l.cik)) tickerOf.set(l.cik, l.ticker);
    const hasTicker = (cik: string) => tickerOf.has(cik);

    const samples = results.map((r) => ({ year: r.baseYear, r, ...returnSample(r.ranked, r.topCount, hasTicker, PER_COHORT, `CY${r.baseYear}`) }));
    for (const s of samples) {
      const withTicker = (ciks: readonly string[]) => ciks.filter(hasTicker).length;
      console.log(
        `CY${s.year}: top tenth ${s.r.topCount} (${withTicker(s.r.ranked.slice(0, s.r.topCount))} with a ticker today), rest ${s.r.ranked.length - s.r.topCount} (${withTicker(s.r.ranked.slice(s.r.topCount))} with a ticker today)`,
      );
    }

    const store = new InMemoryRawResponseStore();
    const from = plainDate(`${BASE_YEARS[0]! + 1}-12-01`);
    const to = plainDate(`${BASE_YEARS.at(-1)! + 3}-12-31`);
    const prices = new Map<string, PricePoint[]>();
    const started = Date.now();
    let requests = 0;
    let failed = 0;
    const load = async (ticker: string): Promise<void> => {
      if (prices.has(ticker) || Date.now() - started > FETCH_BUDGET_MS) return;
      if (requests > 0) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
      requests += 1;
      try {
        prices.set(ticker, [...(await fetchTiingoMonthly({ apiKey, store }, ticker, from, to)).data]);
      } catch (error) {
        failed += 1;
        prices.set(ticker, []);
        if (error instanceof ProviderError && (error.kind === "rate_limited" || error.kind === "unauthorised")) throw error;
      }
    };
    await load(BENCHMARK);
    // Interleave the years so a cut-off run still covers every year.
    const queue: string[] = [];
    for (let i = 0; i < PER_COHORT; i += 1) {
      for (const s of samples) for (const cik of [s.top[i], s.rest[i]]) if (cik) queue.push(tickerOf.get(cik)!);
    }
    for (const ticker of [...new Set(queue)].slice(0, MAX_TICKERS)) await load(ticker);
    console.log(`${requests} price requests, ${failed} failed, ${Math.round((Date.now() - started) / 60000)} minutes`);

    const market = prices.get(BENCHMARK) ?? [];
    const seriesOf = (ciks: readonly string[]) => ciks.map((c) => prices.get(tickerOf.get(c)!)).filter((p): p is PricePoint[] => p !== undefined && p.length > 0);
    const at = (y: number, plus: number): PlainDate => plainDate(`${y + plus}-12-31`);
    for (const s of samples) {
      const buy = at(s.year, 1);
      console.log(`Pre-screen CY${s.year}, bought ${buy}, held to ${at(s.year, 2)} and ${at(s.year, 3)}:`);
      console.log(returnReport("top tenth", cohortReturns(seriesOf(s.top), market, buy, at(s.year, 2), at(s.year, 3))));
      console.log(returnReport("rest", cohortReturns(seriesOf(s.rest), market, buy, at(s.year, 2), at(s.year, 3))));
    }
    // Pooled over all base years: each company-year once, measured against the market over its own dates.
    for (const [label, pick] of [
      ["top tenth", (s: (typeof samples)[number]) => s.top],
      ["rest", (s: (typeof samples)[number]) => s.rest],
    ] as const) {
      const holdings = samples.flatMap((s) => seriesOf(pick(s)).map((rows) => ({ rows, buy: at(s.year, 1), oneYear: at(s.year, 2), twoYear: at(s.year, 3) })));
      console.log(pooledReport(`All years, ${label}`, pooledReturns(holdings, market)));
    }
    expect(prices.get(BENCHMARK)?.length ?? 0).toBeGreaterThan(0);
  });
});
