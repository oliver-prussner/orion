import { addDays, type PlainDate } from "@/core/finance";
import { ProviderError } from "./errors";
import type { KnownClose } from "./newest-closes";
import type { PriceProvider } from "./types";

/** EODHD's free plan, counted from midnight UTC. */
const CALLS_A_DAY = 20;
/** Calls the morning price job may use (PRICE_CALLS_PER_RUN), late in the UTC day. */
const MORNING_CALLS = 18;
/** An older close is asked for again. */
export const FRESH_DAYS = 5;
/** A share without a trade for longer than this has no close worth giving. */
const LOOK_BACK_DAYS = 30;

/** Calls left for questions: two until the morning job has run, then whatever it left. */
export function spareCalls(usedToday: number): number {
  return Math.max(0, (usedToday < MORNING_CALLS ? CALLS_A_DAY - MORNING_CALLS : CALLS_A_DAY) - usedToday);
}

/** Closes of small ASX companies no free list covers, asked from EODHD one call each, as far as the day's spare calls go. */
export async function askAsxCloses(input: { readonly tickers: readonly string[]; readonly names: ReadonlyMap<string, string>; readonly today: PlainDate; readonly spare: number; readonly provider: PriceProvider }): Promise<{ closes: Map<string, KnownClose>; notAsked: string[]; failed: string[] }> {
  const closes = new Map<string, KnownClose>();
  const failed: string[] = [];
  const asked = input.tickers.slice(0, input.spare);
  for (const ticker of asked) {
    try {
      const { data } = await input.provider.getDailyPrices({ provider: input.provider.id, symbol: `${ticker}.AU`, currency: "AUD" }, { from: addDays(input.today, -LOOK_BACK_DAYS), to: addDays(input.today, -1) });
      const last = data.toSorted((a, b) => a.date.localeCompare(b.date)).at(-1);
      if (last) closes.set(ticker, { name: input.names.get(ticker) ?? ticker, date: last.date, close: last.close, provider: input.provider.id, source: "EODHD, end-of-day prices, asked now" });
      else failed.push(ticker);
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      failed.push(ticker);
    }
  }
  return { closes, notAsked: input.tickers.slice(input.spare), failed };
}
