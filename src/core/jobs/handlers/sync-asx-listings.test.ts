import { describe, expect, it } from "vitest";
import type { JobContext } from "../runner";
import { isSaturday, syncAsxListingsHandler } from "./sync-asx-listings";

// Made-up companies.
const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;

const listings = [
  { code: "AAA", name: "Alpha Ltd", type: "stock" as const, isin: null },
  { code: "BBB", name: "Beta Index ETF", type: "etf" as const, isin: null },
  { code: "DDD", name: "DELTA SERIES 2026-1 TRUST", type: "stock" as const, isin: null },
  { code: "GGG", name: "Gamma Ltd", type: "stock" as const, isin: "AU0000000GGG" },
];

function handlerAt(now: string, calls: unknown[], anyDay?: boolean) {
  return syncAsxListingsHandler({
    now: () => new Date(now),
    anyDay,
    fetchList: async () => {
      calls.push("fetch");
      return { data: listings } as never;
    },
    securities: {
      tidyNames: async () => 3,
      addListings: async (exchange, currency, items) => {
        calls.push({ exchange, currency, items });
        return { added: 1, ids: new Map() };
      },
    },
  });
}

describe("syncAsxListingsHandler", () => {
  it("adds every listed share (not ETFs or loan pools) on a Sydney Saturday", async () => {
    const calls: unknown[] = [];
    // 2026-12-25 22:00 UTC is Saturday 26 December in Sydney.
    expect(await handlerAt("2026-12-25T22:00:00Z", calls)(ctx)).toEqual({ day: "2026-12-26", tidied: 3, listed: 2, added: 1 });
    expect(calls).toEqual(["fetch", { exchange: "ASX", currency: "AUD", items: [{ ticker: "AAA", name: "Alpha Ltd" }, { ticker: "GGG", name: "Gamma Ltd" }] }]);
  });

  it("skips other days without a provider call, unless asked to run any day", async () => {
    const calls: unknown[] = [];
    expect(await handlerAt("2026-12-24T22:00:00Z", calls)(ctx)).toMatchObject({ day: "2026-12-25", tidied: 3, skipped: expect.stringContaining("Saturdays") });
    expect(calls).toEqual([]);
    expect(await handlerAt("2026-12-24T22:00:00Z", calls, true)(ctx)).toMatchObject({ listed: 2 });
  });

  it("knows Saturdays", () => {
    expect(isSaturday("2026-12-26")).toBe(true);
    expect(isSaturday("2026-12-27")).toBe(false);
  });
});
