import type { Sector } from "@/core/db/repositories/sectors";
/** Exchanges a watchlist security can be listed on (D-012: ASX and US). */
export const WATCHLIST_EXCHANGES = ["ASX", "NASDAQ", "NYSE"] as const;
export type WatchlistExchange = (typeof WATCHLIST_EXCHANGES)[number];

export const EXCHANGE_CURRENCY: Record<WatchlistExchange, "AUD" | "USD"> = { ASX: "AUD", NASDAQ: "USD", NYSE: "USD" };

const CODE_FORMAT: Record<WatchlistExchange, RegExp> = {
  ASX: /^[A-Z0-9]{2,6}$/,
  NASDAQ: /^[A-Z]{1,5}$/,
  NYSE: /^[A-Z]{1,4}(\.[A-Z])?$/,
};

export function isWatchlistExchange(value: string): value is WatchlistExchange {
  return (WATCHLIST_EXCHANGES as readonly string[]).includes(value);
}

export function isValidCode(exchange: WatchlistExchange, code: string): boolean {
  return CODE_FORMAT[exchange].test(code);
}

/** One security to put on a watchlist, as read from a file or a pasted list. */
export interface WatchlistEntry {
  exchange: WatchlistExchange;
  code: string;
  /** Company name as given; used only when Orion does not know the code yet. */
  name: string | null;
  /** Sydney date it joined the list, when the source says. */
  addedOn: string | null;
  /** Plain decimal strings in the exchange's currency. */
  entryPrice: string | null;
  targetPrice: string | null;
  /** GICS sector the source gives (CommSec's "Sector" column), when it is one of Orion's 11. */
  sector?: Sector | null;
}
