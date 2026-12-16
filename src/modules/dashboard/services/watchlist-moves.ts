import type { StoredClose } from "@/core/db/repositories/prices";
import type { WatchlistItemView } from "@/core/db/repositories/watchlists";
import { priceChange, type Decimal } from "@/core/finance";

export interface WatchlistMove {
  itemId: string;
  watchlistId: string;
  watchlistName: string;
  securityId: string;
  ticker: string;
  name: string;
  exchangeCode: string;
  addedOn: string;
  latest: { date: string; close: Decimal; currency: string } | null;
  /** Fractional move from the last close on or before the day it was added to the latest close; null when either is missing. */
  sinceAdded: Decimal | null;
  /** Why no move can be shown, in plain words; null when there is one. */
  pending: string | null;
}

export interface WatchlistWithItems {
  id: string;
  name: string;
  items: readonly WatchlistItemView[];
}

/**
 * Watchlist items with their price move since they were added, biggest moves
 * first. Items without enough prices come last, with the reason.
 * `latest` is keyed by security id, `whenAdded` by item id.
 */
export function watchlistMoves(
  lists: readonly WatchlistWithItems[],
  latest: ReadonlyMap<string, StoredClose>,
  whenAdded: ReadonlyMap<string, StoredClose>,
): WatchlistMove[] {
  const moves = lists.flatMap((list) =>
    list.items.map((view): WatchlistMove => {
      const last = latest.get(view.security.id) ?? null;
      const added = whenAdded.get(view.item.id) ?? null;
      let sinceAdded: Decimal | null = null;
      let pending: string | null = null;
      if (!last) pending = "No price loaded yet";
      else if (!added) pending = "No price from the day it was added";
      else if (added.currency !== last.currency) pending = "Prices are in different currencies";
      else if (added.close.lte(0)) pending = "Price when added was zero";
      else sinceAdded = priceChange(added.close, last.close).fraction;
      return {
        itemId: view.item.id,
        watchlistId: list.id,
        watchlistName: list.name,
        securityId: view.security.id,
        ticker: view.security.ticker,
        name: view.security.name,
        exchangeCode: view.exchangeCode,
        addedOn: view.item.addedOn,
        latest: last ? { date: last.date, close: last.close, currency: last.currency } : null,
        sinceAdded,
        pending,
      };
    }),
  );
  return moves.sort((a, b) => {
    if (a.sinceAdded && b.sinceAdded) return b.sinceAdded.abs().comparedTo(a.sinceAdded.abs()) || a.ticker.localeCompare(b.ticker);
    if (a.sinceAdded) return -1;
    if (b.sinceAdded) return 1;
    return a.ticker.localeCompare(b.ticker);
  });
}
