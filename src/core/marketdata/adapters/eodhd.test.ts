import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { currency, plainDate } from "@/core/finance";
import { ProviderError } from "../errors";
import { InMemoryRawResponseStore } from "../raw-store";
import { eodhdCurrency, EodhdProvider, parseEodhdDividends, parseEodhdPrices, parseEodhdSplits, parseEodhdSymbols } from "./eodhd";

// Recorded from EODHD on 2026-12-18 (GitHub Actions, provider evaluation part
// "eodhd-sample"): BHP.AU prices 1-12 Dec 2026, BHP.AU dividends since 2025,
// AAPL.US splits since 2010. Public market data.
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const eod = fixture("eodhd-eod-bhp.json");
const div = fixture("eodhd-div-bhp.json");
const splits = fixture("eodhd-splits-aapl.json");
const december = { from: plainDate("2026-12-01"), to: plainDate("2026-12-12") };

describe("EODHD parsers", () => {
  it("reads daily bars as sent, in AUD for ASX symbols", () => {
    const bars = parseEodhdPrices({ body: eod }, "BHP.AU", december);
    expect(bars[0]).toMatchObject({ date: "2026-12-01", currency: "AUD" });
    expect(bars[0]!.close.toString()).toBe("55.65");
    expect(bars[0]!.open!.toString()).toBe("56");
    expect(bars[0]!.volume!.toString()).toBe("8938361");
    expect(bars.map((b) => b.date)).not.toContain("2026-12-05"); // Saturday
  });

  it("turns London pence into pounds, but leaves a London share that trades in dollars alone (D-167)", () => {
    const [bar] = parseEodhdPrices({ body: eod }, "XYZ.LSE", december);
    expect(bar).toMatchObject({ currency: "GBP" });
    expect([bar!.open, bar!.high, bar!.low, bar!.close, bar!.adjustedClose].map(String)).toEqual(["0.56", "0.5605", "0.5535", "0.5565", "0.5565"]);
    expect(bar!.volume!.toString()).toBe("8938361");
    const [dollars] = parseEodhdPrices({ body: eod }, "XYZ.LSE", december, currency("USD"));
    expect(dollars).toMatchObject({ currency: "USD" });
    expect(dollars!.close.toString()).toBe("55.65");
    expect(parseEodhdPrices({ body: eod }, "XYZ.TO", december)[0]).toMatchObject({ currency: "CAD" });
  });

  it("keeps decimals exactly as written in the JSON", () => {
    const [bar] = parseEodhdPrices({ body: '[{"date":"2026-12-01","open":0.1,"high":0.30000000000000004,"low":0.1,"close":0.3,"adjusted_close":0.3,"volume":1}]' }, "XYZ.AU", december);
    expect(bar!.high!.toString()).toBe("0.30000000000000004");
    expect(bar!.close.toString()).toBe("0.3");
  });

  it("reads dividends with payment date and franking, at the amount paid", () => {
    const actions = parseEodhdDividends({ body: div }, { from: plainDate("2026-01-01"), to: plainDate("2026-12-31") });
    expect(actions).toHaveLength(2);
    const first = actions[0]!;
    expect(first.type).toBe("dividend");
    if (first.type !== "dividend") return;
    expect([first.exDate, first.payDate, first.amount.toString(), first.currency, first.frankingPercent?.toString()]).toEqual(["2026-03-05", "2026-03-26", "1.03847", "AUD", "100"]);
  });

  it("reads splits as new shares for old", () => {
    const actions = parseEodhdSplits({ body: splits }, { from: plainDate("2010-01-01"), to: plainDate("2026-12-31") });
    expect(actions.map((a) => (a.type === "split" ? [a.exDate, a.from.toString(), a.to.toString()] : null))).toEqual([
      ["2014-06-09", "1", "7"],
      ["2020-08-31", "1", "4"],
    ]);
  });

  it("rejects an error page or an unknown exchange", () => {
    expect(() => parseEodhdPrices({ body: "Unauthenticated" }, "BHP.AU", december)).toThrow(ProviderError);
    expect(() => parseEodhdPrices({ body: '{"error":"x"}' }, "BHP.AU", december)).toThrow(ProviderError);
    expect(() => eodhdCurrency("BHP.XX")).toThrow(ProviderError);
  });
});

describe("EodhdProvider", () => {
  function provider(responses: Record<string, string>, status = 200) {
    const calls: string[] = [];
    const store = new InMemoryRawResponseStore();
    const eodhd = new EodhdProvider({
      apiKey: "secret-key",
      store,
      fetchImpl: async (url) => {
        calls.push(url);
        const path = new URL(url).pathname.split("/")[2]!;
        return new Response(responses[path] ?? "[]", { status, headers: { "content-type": "application/json" } });
      },
    });
    return { eodhd, store, calls };
  }
  const bhp = { provider: "eodhd", symbol: "BHP.AU" };

  it("stores the raw response without the key and reuses it", async () => {
    const { eodhd, store, calls } = provider({ eod });
    const first = await eodhd.getDailyPrices(bhp, december);
    await eodhd.getDailyPrices(bhp, december);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("api_token=secret-key");
    expect(first.raw.request).not.toContain("secret");
    expect(JSON.stringify(store.entries)).not.toContain("secret-key");
    expect(first.licence).toBe("personal");
    expect(first.data).toHaveLength(9);
  });

  it("combines dividends and splits in date order", async () => {
    const { eodhd } = provider({ div, splits });
    const result = await eodhd.getCorporateActions({ provider: "eodhd", symbol: "AAPL.US" }, { from: plainDate("2010-01-01"), to: plainDate("2026-12-31") });
    expect(result.data.map((a) => `${a.type} ${a.exDate}`)).toEqual([
      "split 2014-06-09",
      "split 2020-08-31",
      "dividend 2025-03-06",
      "dividend 2025-09-04",
      "dividend 2026-03-05",
      "dividend 2026-09-03",
    ]);
  });

  it("maps the daily limit to a retryable error, without the key in the message", async () => {
    const { eodhd } = provider({}, 429);
    const error = await eodhd.getDailyPrices(bhp, december).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).retryable).toBe(true);
    expect((error as Error).message).not.toContain("secret");
  });

  it("refuses to start without a key", () => {
    expect(() => new EodhdProvider({ apiKey: "", store: new InMemoryRawResponseStore() })).toThrow(ProviderError);
  });
});

describe("parseEodhdSymbols", () => {
  // First and last rows of the real ASX list (provider evaluation, 2026-12-25), plus made-up rows for the other types.
  const recorded = JSON.parse(readFileSync(new URL("./fixtures/eodhd-symbols-au-excerpt.json", import.meta.url), "utf8")) as Record<string, unknown>[];
  const madeUp = [
    { Code: "EGX", Name: " Example Graphite Ltd ", Country: "Australia", Exchange: "AU", Currency: "AUD", Type: "Common Stock", Isin: "AU0000000EGX" },
    { Code: "EGXN", Name: "Example Graphite Notes", Country: "Australia", Exchange: "AU", Currency: "AUD", Type: "Notes", Isin: null },
    { Code: "EG-X", Name: "Bad code Ltd", Country: "Australia", Exchange: "AU", Currency: "AUD", Type: "Common Stock", Isin: null },
  ];
  const body = JSON.stringify([...recorded, ...madeUp]);

  it("keeps shares and ETFs with plain codes and leaves out funds, notes and odd codes", () => {
    expect(parseEodhdSymbols({ body }, 1)).toEqual([
      { code: "ZYAU", name: "Global X S&P/ASX 200 High Dividend ETF", type: "etf", isin: "AU00000ZYAU3" },
      { code: "ZYUS", name: "Global X S&P 500 High Yield Low Volatility ETF", type: "etf", isin: "AU00000ZYUS5" },
      { code: "EGX", name: "Example Graphite Ltd", type: "stock", isin: "AU0000000EGX" },
    ]);
  });

  it("refuses a short or malformed list instead of shrinking the security master", () => {
    expect(() => parseEodhdSymbols({ body })).toThrow(/only 3 listings/);
    expect(() => parseEodhdSymbols({ body: '{"error":"x"}' }, 1)).toThrow(ProviderError);
  });
});
