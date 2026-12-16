import { addDays, plainDate, type CurrencyCode } from "@/core/finance";
import type { FxRatesRepository } from "@/core/db/repositories/fx-rates";
import type { FxProvider } from "@/core/marketdata";
import { PermanentJobError, type JobHandler } from "../runner";

export const SYNC_FX_JOB = "sync-fx";

/** Currencies kept against AUD (ROADMAP A5, D-021). Extend when holdings need more. */
export const SYNCED_FX_QUOTES: readonly CurrencyCode[] = ["USD", "EUR", "GBP", "NZD", "CAD", "CHF", "HKD", "SGD", "CNY", "JPY"];

/** Days re-read each run, so a missed run or a late RBA correction is picked up. */
export const FX_LOOKBACK_DAYS = 10;

/**
 * Daily job: reads AUD-based rates for the last few days from the FX provider
 * and upserts them. Each currency is its own step, so a retry skips the ones
 * already stored. Upserting makes every step safe to repeat.
 */
export function syncFxHandler(deps: { provider: FxProvider; fxRates: FxRatesRepository; quotes?: readonly CurrencyCode[] }): JobHandler {
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError("sync-fx payload needs a day (YYYY-MM-DD)");
    const to = plainDate(payload.day);
    const range = { from: addDays(to, -FX_LOOKBACK_DAYS), to };
    const written: Record<string, number> = {};
    for (const quote of deps.quotes ?? SYNCED_FX_QUOTES) {
      written[quote] = await ctx.step(`AUD/${quote}`, async () => {
        const result = await deps.provider.getDailyFxRates("AUD", quote, range);
        return deps.fxRates.upsert(result.data, result);
      });
    }
    return { from: range.from, to: range.to, written };
  };
}
