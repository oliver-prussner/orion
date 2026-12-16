import { describe, expect, it, vi } from "vitest";
import type { SecurityRow } from "@/core/db/repositories/securities";
import type { WatchlistItemView } from "@/core/db/repositories/watchlists";
import { addToWatchlist, AddItemInput, WatchlistInputError, watchlistRows, type WatchlistDeps } from "./watchlist-items";

const LIST = "11111111-1111-4111-8111-111111111111";
const security = (ticker: string, name = `${ticker} Ltd`): SecurityRow => ({
  id: `sec-${ticker}`,
  exchangeId: "ex",
  ticker,
  name,
  type: "stock",
  currency: "AUD",
  isin: null,
  status: "active",
  listedOn: null,
  delistedOn: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
});

function view(ticker: string, overrides: Partial<WatchlistItemView> = {}): WatchlistItemView {
  return {
    item: { id: `item-${ticker}`, userId: "u", watchlistId: LIST, securityId: `sec-${ticker}`, note: null, createdAt: new Date("2026-11-02T03:00:00Z"), updatedAt: new Date(0) },
    security: security(ticker),
    exchangeCode: "ASX",
    latestClose: null,
    closeWhenAdded: null,
    ...overrides,
  };
}

function deps(known: SecurityRow[], items: WatchlistItemView[] = []) {
  const ensure = vi.fn(async (input: { ticker: string; name: string; type: string }) => ({ ...security(input.ticker, input.name), type: input.type as SecurityRow["type"] }));
  const addItem = vi.fn(async (input: { watchlistId: string; securityId: string; note?: string | null }) => ({ id: "new", ...input }));
  const d = {
    securities: { findActive: async (_ex: string, codes: readonly string[]) => new Map(known.filter((s) => codes.includes(s.ticker)).map((s) => [s.ticker, s])), ensure },
    watchlists: { listItems: async () => items, addItem },
  } as unknown as WatchlistDeps;
  return { d, ensure, addItem };
}

describe("AddItemInput", () => {
  it("upper-cases and checks the code", () => {
    expect(AddItemInput.parse({ watchlistId: LIST, code: " bhp " }).code).toBe("BHP");
    expect(AddItemInput.safeParse({ watchlistId: LIST, code: "B" }).success).toBe(false);
    expect(AddItemInput.safeParse({ watchlistId: LIST, code: "BHP.AX" }).success).toBe(false);
  });
});

describe("addToWatchlist", () => {
  it("adds a security Orion already knows", async () => {
    const { d, ensure, addItem } = deps([security("BHP")]);
    await addToWatchlist(d, "u", { watchlistId: LIST, code: "BHP", note: "Copper" });
    expect(ensure).not.toHaveBeenCalled();
    expect(addItem).toHaveBeenCalledWith({ watchlistId: LIST, securityId: "sec-BHP", note: "Copper" });
  });

  it("needs a name for a new code, then creates it (ETFs recognised by name)", async () => {
    const { d, ensure } = deps([]);
    await expect(addToWatchlist(d, "u", { watchlistId: LIST, code: "VAS" })).rejects.toThrow(WatchlistInputError);
    const { security: created } = await addToWatchlist(d, "u", { watchlistId: LIST, code: "VAS", securityName: "Vanguard Australian Shares ETF" });
    expect(ensure).toHaveBeenCalledTimes(1);
    expect(created.type).toBe("etf");
  });

  it("refuses a security already on the list", async () => {
    const { d } = deps([security("BHP")], [view("BHP")]);
    await expect(addToWatchlist(d, "u", { watchlistId: LIST, code: "BHP" })).rejects.toThrow("already on this watchlist");
  });
});

describe("watchlistRows", () => {
  it("leaves prices pending when none are stored", () => {
    const [row] = watchlistRows([view("AAA")]);
    expect(row).toMatchObject({ ticker: "AAA", lastClose: null, sinceAdded: null, addedOn: "2026-11-02" });
  });

  it("measures the move since the close on the day added (hand-checked: 1.10 to 1.55 is +40.91%)", () => {
    const [row] = watchlistRows([
      view("AAA", {
        latestClose: { date: "2026-12-15", close: "1.55", currency: "AUD", provider: "p" },
        closeWhenAdded: { date: "2026-11-02", close: "1.10", currency: "AUD", provider: "p" },
      }),
    ]);
    expect(row!.sinceAdded!.fraction.times(100).toFixed(2)).toBe("40.91");
    expect(row!.sinceAdded!.fromDate).toBe("2026-11-02");
  });

  it("shows no change when the security had no price yet on the day added, or the close was zero", () => {
    const latest = { date: "2026-12-15", close: "1.55", currency: "AUD", provider: "p" };
    expect(watchlistRows([view("AAA", { latestClose: latest })])[0]!.sinceAdded).toBeNull();
    expect(watchlistRows([view("AAA", { latestClose: latest, closeWhenAdded: { ...latest, close: "0.000" } })])[0]!.sinceAdded).toBeNull();
  });
});
