import type { WatchlistItemView } from "@/core/db/repositories/watchlists";
import { priceChange, toDecimal, type Decimal } from "@/core/finance";

export interface WatchlistMove {
  itemId: string;
  watchlistId: string;
  watchlistName: string;
  securityId: string;
  ticker: string;
  name: string;
  exchangeCode: string;
  latest: { date: string; close: string; currency: string } | null;
  /** Fractional move from the close when the item was added to the latest close; null when either is missing. */
  sinceAdded: Decimal | null;
  /** Why no move can be shown, in plain words; null when there is one. */
  pending: string | null;
}

/**
 * Watchlist items with their move since they were added, biggest moves first.
 * Items without enough prices come last, with the reason.
 */
export function watchlistMoves(lists: readonly { id: string; name: string; items: readonly WatchlistItemView[] }[]): WatchlistMove[] {
  const moves = lists.flatMap((list) =>
    list.items.map((view): WatchlistMove => {
      const { latestClose: latest, closeWhenAdded: added } = view;
      let sinceAdded: Decimal | null = null;
      let pending: string | null = null;
      if (!latest) pending = "No price loaded yet";
      else if (!added) pending = "No price from the day it was added";
      else if (added.currency !== latest.currency) pending = "Prices are in different currencies";
      else if (toDecimal(added.close).lte(0)) pending = "Price when added was zero";
      else sinceAdded = priceChange(added.close, latest.close).fraction;
      return {
        itemId: view.item.id,
        watchlistId: list.id,
        watchlistName: list.name,
        securityId: view.security.id,
        ticker: view.security.ticker,
        name: view.security.name,
        exchangeCode: view.exchangeCode,
        latest: latest ? { date: latest.date, close: latest.close, currency: latest.currency } : null,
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
