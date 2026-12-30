import { addDays, dateParts, isBefore, plainDate, type PlainDate } from "@/core/finance";
import type { PricesRepository, PriceSyncTarget } from "@/core/db/repositories/prices";
import { lastTradingDayBefore, ProviderError, type PriceProvider } from "@/core/marketdata";
import { SP500_AUD } from "@/core/portfolio";
import { PermanentJobError, type JobHandler } from "../runner";

export const SYNC_PRICES_JOB = "sync-prices";

/** EODHD's free plan allows 20 calls a day; keep 1 for Saturday's ASX symbol list and 1 for a hand-run check. */
export const PRICE_CALLS_PER_RUN = 18;
/** Tiingo's free plan allows 50 calls an hour and 1,000 a day (D-151). */
export const US_PRICE_CALLS_PER_RUN = 45;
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
 * A security that already has its market's newest close costs no call.
 * Each security is its own step, so a retry skips those already stored.
 * Hitting the provider's limit ends the run early without failing it.
 * Calls left over read ASX companies Claude passed over (D-161).
 * With a second source for US shares (D-151), those use its calls instead, and
 * fall back to the first source when it refuses the key or its limit is reached.
 */
export function syncPricesHandler(deps: {
  provider: () => PriceProvider;
  prices: PricesRepository;
  providerId: string;
  callsPerRun?: number;
  /** A source of its own for US shares; null when its key is not set. */
  usProvider?: () => PriceProvider | null;
}): JobHandler {
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError("sync-prices payload needs a day (YYYY-MM-DD)");
    const day = plainDate(payload.day);
    // A close that cannot exist yet is not worth a call: each market's own weekends and holidays count.
    const newest = (exchangeCode: string) => lastTradingDayBefore(day, exchangeCode);
    let provider: PriceProvider;
    try {
      provider = deps.provider();
    } catch (error) {
      if (error instanceof ProviderError && error.kind === "unauthorised") throw new PermanentJobError(error.message);
      throw error;
    }

    const targets = await deps.prices.syncTargets(deps.providerId, SP500_AUD);
    const due = targets.filter((t) => t.latestDate === null || isBefore(t.latestDate, newest(t.exchangeCode)));
    const budget = deps.callsPerRun ?? (isSunday(day) ? PRICE_CALLS_ON_SUNDAY : PRICE_CALLS_PER_RUN);
    const results: Record<string, Outcome> = {};
    const unknown: string[] = [];
    let calls = 0;
    let limited = false;
    const us = deps.usProvider?.() ?? null;
    let usCalls = 0;
    let usStopped = false;

    // Calls nobody followed needs show whether a company Claude passed over came down to the price worth another look (D-161).
    const spare = await deps.prices.lookTargets(deps.providerId, day, budget);
    const dueIds = new Set(targets.map((t) => t.securityId));
    const looks = spare.filter((t) => !dueIds.has(t.securityId) && (t.latestDate === null || isBefore(t.latestDate, newest(t.exchangeCode))));

    for (const target of [...due, ...looks]) {
      const ownSymbol = eodhdSymbol(target);
      if (!ownSymbol) {
        unknown.push(`${target.exchangeCode}:${target.ticker}`);
        continue;
      }
      const viaUs: boolean = us !== null && !usStopped && usCalls < US_PRICE_CALLS_PER_RUN && EODHD_SUFFIX[target.exchangeCode] === "US";
      if (!viaUs && (calls >= budget || limited)) {
        if (us === null || usStopped) break;
        continue;
      }
      if (viaUs) usCalls++;
      else calls++;
      const source: PriceProvider = viaUs ? us! : provider;
      const symbol: string = viaUs ? target.ticker : ownSymbol;
      const from = target.latestDate ? addDays(target.latestDate, -PRICE_OVERLAP_DAYS) : addDays(day, -PRICE_HISTORY_DAYS);
      results[symbol] = await ctx.step(target.securityId, async (): Promise<Outcome> => {
        try {
          const result = await source.getDailyPrices({ provider: source.id, symbol }, { from, to: addDays(day, -1) });
          return { status: "stored", symbol, from, written: await deps.prices.upsert(target.securityId, result.data, result) };
        } catch (error) {
          if (!(error instanceof ProviderError)) throw error;
          return { status: "failed", symbol, reason: error.kind };
        }
      });
      const outcome: Outcome | undefined = results[symbol];
      if (outcome?.status !== "failed") continue;
      if (viaUs) usStopped ||= outcome.reason === "rate_limited" || outcome.reason === "unauthorised";
      else limited ||= outcome.reason === "rate_limited";
    }

    const looksRead = looks.filter((t) => { const symbol = eodhdSymbol(t); return symbol !== null && symbol in results; }).length;
    const done = Object.keys(results).length - looksRead;
    return {
      day,
      newestExpected: Object.fromEntries([...new Set(targets.map((t) => t.exchangeCode))].map((code) => [code, newest(code)])),
      securities: targets.length,
      upToDate: targets.length - due.length,
      fetched: done,
      waiting: due.length - done - unknown.length,
      rateLimited: limited,
      looksRead,
      ...(us ? { usCalls, usStopped } : {}),
      noSymbol: unknown,
      results,
    };
  };
}
