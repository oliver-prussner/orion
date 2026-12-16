import { describe, expect, it } from "vitest";
import type { StoredClose, WatchlistItemView } from "@/core/db/repositories/watchlists";
import { watchlistMoves } from "./watchlist-moves";

// Made-up securities and prices.
const close = (value: string, currency = "AUD"): StoredClose => ({ date: "2026-12-15", close: value, currency, provider: "test" });
const view = (ticker: string, latestClose: StoredClose | null, closeWhenAdded: StoredClose | null): WatchlistItemView =>
  ({
    item: { id: `item-${ticker}` },
    security: { id: `sec-${ticker}`, ticker, name: `Test ${ticker}` },
    exchangeCode: "ASX",
    latestClose,
    closeWhenAdded,
  }) as unknown as WatchlistItemView; // only the fields the function reads

describe("watchlistMoves", () => {
  it("ranks by the size of the move since added, then lists items without one with the reason (hand-worked)", () => {
    const moves = watchlistMoves([
      {
        id: "w1",
        name: "Ideas",
        items: [
          view("UP", close("1.10"), close("1.00")), // +10%
          view("DOWN", close("0.75"), close("1.00")), // -25%
          view("NEW", null, null),
          view("FX", close("2", "USD"), close("2")),
          view("LATE", close("3"), null),
        ],
      },
    ]);
    expect(moves.map((m) => [m.ticker, m.sinceAdded?.toFixed(2) ?? m.pending])).toEqual([
      ["DOWN", "-0.25"],
      ["UP", "0.10"],
      ["FX", "Prices are in different currencies"],
      ["LATE", "No price from the day it was added"],
      ["NEW", "No price loaded yet"],
    ]);
    expect(moves[0]).toMatchObject({ watchlistName: "Ideas", exchangeCode: "ASX", latest: { close: "0.75", currency: "AUD" } });
  });
});
