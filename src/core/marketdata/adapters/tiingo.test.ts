import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import { InMemoryRawResponseStore } from "../raw-store";
import { ProviderError } from "../errors";
import { fetchTiingoMonthly, parseTiingoActions, parseTiingoDaily, parseTiingoPrices, splitFromFactor, tiingoTicker, TiingoProvider } from "./tiingo";

// Shape of api.tiingo.com/tiingo/daily/<ticker>/prices?resampleFreq=monthly (made-up figures).
const BODY = JSON.stringify([
  { date: "2020-01-31T00:00:00.000Z", close: 100, adjClose: 95.123456789, divCash: 0, splitFactor: 1 },
  { date: "2020-02-28T00:00:00.000Z", close: 104, adjClose: 99.5, divCash: 0.5, splitFactor: 1 },
  { date: "2020-03-31T00:00:00.000Z", close: 0, adjClose: null, divCash: 0, splitFactor: 1 },
]);

describe("Tiingo monthly prices", () => {
  it("writes class shares with a dash", () => {
    expect(tiingoTicker("brk.b")).toBe("BRK-B");
    expect(tiingoTicker("BF/B")).toBe("BF-B");
  });

  it("keeps exact adjusted closes and drops empty rows", () => {
    const rows = parseTiingoPrices({ body: BODY });
    expect(rows.map((r) => [r.date, r.adjClose.toString()])).toEqual([
      ["2020-01-31", "95.123456789"],
      ["2020-02-28", "99.5"],
    ]);
  });

  it("rejects a body that is not a price list", () => {
    expect(() => parseTiingoPrices({ body: '{"detail":"Not found."}' })).toThrow(ProviderError);
  });

  it("sends the key in a header, keeps it out of the stored request, and reuses the stored response", async () => {
    const store = new InMemoryRawResponseStore();
    const seen: { url: string; auth: string | null }[] = [];
    const fetchImpl = async (url: string, init?: RequestInit) => {
      seen.push({ url, auth: new Headers(init?.headers).get("Authorization") });
      return new Response(BODY, { status: 200, headers: { "content-type": "application/json" } });
    };
    const options = { apiKey: "test-key", store, fetchImpl };
    const first = await fetchTiingoMonthly(options, "BRK.B", plainDate("2020-01-01"), plainDate("2020-03-31"));
    expect(first.fromCache).toBe(false);
    expect(first.data).toHaveLength(2);
    expect(first.licence).toBe("personal");
    expect(seen[0]!.url).toBe("https://api.tiingo.com/tiingo/daily/BRK-B/prices?startDate=2020-01-01&endDate=2020-03-31&resampleFreq=monthly");
    expect(seen[0]!.auth).toBe("Token test-key");
    expect(first.raw.request).not.toContain("test-key");
    const again = await fetchTiingoMonthly(options, "BRK.B", plainDate("2020-01-01"), plainDate("2020-03-31"));
    expect(again.fromCache).toBe(true);
    expect(seen).toHaveLength(1);
  });
});

describe("Tiingo daily prices (D-151)", () => {
  const range = { from: plainDate("2026-12-10"), to: plainDate("2026-12-11") };
  const body = '[{"date":"2026-12-09T00:00:00.000Z","close":9,"adjClose":9},{"date":"2026-12-10T00:00:00.000Z","open":10.1,"high":10.9,"low":10,"close":10.10,"adjClose":10.05,"volume":1200,"divCash":0,"splitFactor":1},{"date":"2026-12-11T00:00:00.000Z","close":0,"adjClose":0}]';

  it("keeps the traded and the adjusted close, inside the dates asked for", () => {
    const bars = parseTiingoDaily({ body }, range);
    expect(bars.map((b) => [b.date, b.close.toString(), b.adjustedClose?.toString(), b.high?.toString(), b.volume?.toString(), b.currency])).toEqual([["2026-12-10", "10.1", "10.05", "10.9", "1200", "USD"]]);
  });

  it("needs a key and its own kind of symbol", () => {
    const store = new InMemoryRawResponseStore();
    expect(() => new TiingoProvider({ apiKey: "", store })).toThrow(ProviderError);
    expect(() => new TiingoProvider({ apiKey: "k", store }).getDailyPrices({ provider: "eodhd", symbol: "AAA.US" }, range)).toThrow(ProviderError);
  });
});

describe("Tiingo dividends and splits (D-197)", () => {
  it.each([
    ["10", "1:10"],
    ["1.5", "2:3"],
    ["1.25", "4:5"],
    ["0.1", "10:1"],
    ["0.333333", "3:1"],
    ["0.3333", "3:1"],
    ["0.66667", "3:2"],
    ["0.005", "200:1"],
    ["1", null],
    ["0", null],
    ["1.2812", null],
  ])("reads a factor of %s as %s", (factor, expected) => {
    const split = splitFromFactor(toDecimal(factor));
    expect(split && `${split.from}:${split.to}`).toBe(expected);
  });

  it("takes each day's dividend and split from the price rows, inside the dates asked for", () => {
    const body = '[{"date":"2026-12-09T00:00:00.000Z","close":9,"divCash":1,"splitFactor":1},{"date":"2026-12-10T00:00:00.000Z","close":9,"divCash":0.26,"splitFactor":1},{"date":"2026-12-11T00:00:00.000Z","close":4.5,"divCash":0,"splitFactor":2}]';
    const actions = parseTiingoActions({ body }, { from: plainDate("2026-12-10"), to: plainDate("2026-12-11") });
    expect(actions.map((a) => (a.type === "split" ? [a.exDate, `${a.from}:${a.to}`] : [a.exDate, a.amount.toString(), a.currency]))).toEqual([["2026-12-10", "0.26", "USD"], ["2026-12-11", "1:2"]]);
  });
});
