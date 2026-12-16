import { describe, expect, it } from "vitest";
import type { StoredClose } from "@/core/db/repositories/prices";
import type { WatchlistItemView } from "@/core/db/repositories/watchlists";
import { currency, plainDate, toDecimal } from "@/core/finance";
import { watchlistMoves } from "./watchlist-moves";

// Made-up securities and prices.
const close = (ticker: string, value: string, code = "AUD"): StoredClose => ({
  securityId: `sec-${ticker}`,
  date: plainDate("2026-12-15"),
  close: toDecimal(value),
  currency: currency(code),
  provider: "test",
});
const view = (ticker: string): WatchlistItemView =>
  ({
    item: { id: `item-${ticker}`, addedOn: "2026-11-02" },
    security: { id: `sec-${ticker}`, ticker, name: `Test ${ticker}` },
    exchangeCode: "ASX",
  }) as unknown as WatchlistItemView; // only the fields the function reads

describe("watchlistMoves", () => {
  it("ranks by the size of the move since added, then lists items without one with the reason (hand-worked)", () => {
    const tickers = ["UP", "DOWN", "NEW", "FX", "LATE"];
    const latest = new Map([
      ["sec-UP", close("UP", "1.10")],
      ["sec-DOWN", close("DOWN", "0.75")],
      ["sec-FX", close("FX", "2", "USD")],
      ["sec-LATE", close("LATE", "3")],
    ]);
    const added = new Map([
      ["item-UP", close("UP", "1.00")], // +10%
      ["item-DOWN", close("DOWN", "1.00")], // -25%
      ["item-FX", close("FX", "2")],
    ]);
    const moves = watchlistMoves([{ id: "w1", name: "Ideas", items: tickers.map(view) }], latest, added);
    expect(moves.map((m) => [m.ticker, m.sinceAdded?.toFixed(2) ?? m.pending])).toEqual([
      ["DOWN", "-0.25"],
      ["UP", "0.10"],
      ["FX", "Prices are in different currencies"],
      ["LATE", "No price from the day it was added"],
      ["NEW", "No price loaded yet"],
    ]);
    expect(moves[0]).toMatchObject({ watchlistName: "Ideas", exchangeCode: "ASX", addedOn: "2026-11-02" });
    expect(moves[0]!.latest!.close.toFixed(2)).toBe("0.75");
  });
});
