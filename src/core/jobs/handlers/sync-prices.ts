import { addDays, dateParts, isBefore, plainDate, type PlainDate } from "@/core/finance";
import type { PricesRepository, PriceSyncTarget } from "@/core/db/repositories/prices";
import { ProviderError, type PriceProvider } from "@/core/marketdata";
import { SP500_AUD } from "@/core/portfolio";
import { PermanentJobError, type JobHandler } from "../runner";

export const SYNC_PRICES_JOB = "sync-prices";

/** EODHD's free plan allows 20 calls a day; keep 1 for Saturday's ASX symbol list and 1 for a hand-run check. */
export const PRICE_CALLS_PER_RUN = 18;
/** On Sundays the corporate actions job needs most of the day's calls, so prices left over from Saturday get only a few. */
export const PRICE_CALLS_ON_SUNDAY = 5;
/** History fetched for a security with no stored prices (the free plan's limit). */
export const PRICE_HISTORY_DAYS = 365;
/** Days re-read before the latest stored close, so provider corrections are picked up. */
export const PRICE_OVERLAP_DAYS = 5;

/** EODHD exchange suffix per Orion exchange code. */
const EODHD_SUFFIX: Record<string, string> = { ASX: "AU", NASDAQ: "US", NYSE: "US" };

/** The provider symbol for a security, or null when Orion does not know it. */
export function eodhdSymbol(target: Pick<PriceSyncTarget, "symbol" | "ticker" | "exchangeCode">): string | null {
  if (target.symbol) return target.symbol;
  const suffix = EODHD_SUFFIX[target.exchangeCode];
  // EODHD writes share classes with a dash: BRK.B -> BRK-B.US.
  return suffix ? `${target.ticker.replace(/\./g, "-")}.${suffix}` : null;
}

/** The last weekday before `day`: the newest close that can exist at the morning run. */
export function lastTradingDayBefore(day: PlainDate): PlainDate {
  let d = addDays(day, -1);
  for (;;) {
    const { year, month, day: dd } = dateParts(d);
    const weekday = new Date(Date.UTC(year, month - 1, dd)).getUTCDay();
    if (weekday !== 0 && weekday !== 6) return d;
    d = addDays(d, -1);
  }
}

/** True for a Sunday. */
export function isSunday(day: PlainDate): boolean {
  const { year, month, day: d } = dateParts(day);
  return new Date(Date.UTC(year, month - 1, d)).getUTCDay() === 0;
}

type Outcome =
  | { status: "stored"; symbol: string; from: PlainDate; written: number }
  | { status: "failed"; symbol: string; reason: string };

/**
 * Daily job (#18): stores end-of-day prices for every security in a portfolio
 * or on a watchlist, every company researched or valued, and every account benchmark, within the provider's daily call limit. Held securities and
 * those longest without a price go first; the rest wait for the next run.
 * Each security is its own step, so a retry skips those already stored.
 * Hitting the provider's limit ends the run early without failing it.
 */
export function syncPricesHandler(deps: {
  provider: () => PriceProvider;
  prices: PricesRepository;
  providerId: string;
  callsPerRun?: number;
}): JobHandler {
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError("sync-prices payload needs a day (YYYY-MM-DD)");
    const day = plainDate(payload.day);
    const newest = lastTradingDayBefore(day);
    let provider: PriceProvider;
    try {
      provider = deps.provider();
    } catch (error) {
      if (error instanceof ProviderError && error.kind === "unauthorised") throw new PermanentJobError(error.message);
      throw error;
    }

    const targets = await deps.prices.syncTargets(deps.providerId, SP500_AUD);
    const due = targets.filter((t) => t.latestDate === null || isBefore(t.latestDate, newest));
    const budget = deps.callsPerRun ?? (isSunday(day) ? PRICE_CALLS_ON_SUNDAY : PRICE_CALLS_PER_RUN);
    const results: Record<string, Outcome> = {};
    const unknown: string[] = [];
    let calls = 0;
    let limited = false;

    for (const target of due) {
      const symbol = eodhdSymbol(target);
      if (!symbol) {
        unknown.push(`${target.exchangeCode}:${target.ticker}`);
        continue;
      }
      if (calls >= budget || limited) break;
      calls++;
      const from = target.latestDate ? addDays(target.latestDate, -PRICE_OVERLAP_DAYS) : addDays(day, -PRICE_HISTORY_DAYS);
      results[symbol] = await ctx.step(target.securityId, async (): Promise<Outcome> => {
        try {
          const result = await provider.getDailyPrices({ provider: deps.providerId, symbol }, { from, to: addDays(day, -1) });
          return { status: "stored", symbol, from, written: await deps.prices.upsert(target.securityId, result.data, result) };
        } catch (error) {
          if (!(error instanceof ProviderError)) throw error;
          if (error.kind === "rate_limited") limited = true;
          return { status: "failed", symbol, reason: error.kind };
        }
      });
      if (results[symbol]?.status === "failed" && results[symbol].reason === "rate_limited") limited = true;
    }

    const done = Object.keys(results).length;
    return {
      day,
      newestExpected: newest,
      securities: targets.length,
      upToDate: targets.length - due.length,
      fetched: done,
      waiting: due.length - done - unknown.length,
      rateLimited: limited,
      noSymbol: unknown,
      results,
    };
  };
}
