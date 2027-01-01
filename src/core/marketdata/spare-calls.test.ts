import { describe, expect, it } from "vitest";
import { currency, plainDate, toDecimal } from "@/core/finance";
import { ProviderError } from "./errors";
import { askAsxCloses, spareCalls } from "./spare-calls";
import type { PriceProvider } from "./types";

describe("spare price calls", () => {
  it("keeps the morning job's 18 of the day's 20 calls", () => {
    expect([0, 1, 2, 3, 17, 18, 19, 20, 25].map(spareCalls)).toEqual([2, 1, 0, 0, 0, 2, 1, 0, 0]);
  });

  it("asks as far as the spare calls go and gives the last close, however long a share has not traded", async () => {
    const asked: string[] = [];
    // Made-up companies and prices.
    const provider = {
      id: "eodhd",
      getDailyPrices: async ({ symbol }: { symbol: string }) => {
        asked.push(symbol);
        if (symbol === "GONE.AU") throw new ProviderError("eodhd", "not_found", "no such share");
        const bar = (date: string, close: string) => ({ date: plainDate(date), open: null, high: null, low: null, close: toDecimal(close), adjustedClose: null, volume: null, currency: currency("AUD") });
        return { data: [bar("2027-01-05", "0.041"), bar("2026-12-30", "0.05")] };
      },
    } as unknown as PriceProvider;
    const out = await askAsxCloses({ tickers: ["TINY", "GONE", "LEFT"], names: new Map([["TINY", "Tiny Example Ltd"]]), today: plainDate("2027-01-10"), spare: 2, provider });
    expect(asked).toEqual(["TINY.AU", "GONE.AU"]);
    expect(out.closes.get("TINY")).toMatchObject({ name: "Tiny Example Ltd", date: "2027-01-05", source: expect.stringContaining("EODHD") });
    expect(out.closes.get("TINY")!.close.toString()).toBe("0.041");
    expect(out).toMatchObject({ notAsked: ["LEFT"], failed: ["GONE"] });
  });
});
