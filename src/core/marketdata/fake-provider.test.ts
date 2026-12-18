import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import { ProviderError } from "./errors";
import { FakeMarketDataProvider, fakePriceSeries } from "./fake-provider";
import type { PriceBar } from "./types";

const d = plainDate;
const fixedNow = new Date("2026-12-16T07:00:00Z");
const sym = { provider: "fake", symbol: "TST.AU" };

const bar = (date: string, close: string, extra: Partial<PriceBar> = {}): PriceBar => ({
  date: d(date),
  open: null,
  high: null,
  low: null,
  close: toDecimal(close),
  adjustedClose: null,
  volume: null,
  currency: "AUD",
  ...extra,
});

const provider = new FakeMarketDataProvider(
  {
    securities: {
      "TST.AU": {
        prices: [bar("2026-12-14", "1.00"), bar("2026-12-15", "1.05"), bar("2026-12-16", "1.10")],
        statements: [
          {
            type: "income",
            fiscalPeriod: "FY2026",
            periodStart: d("2025-07-01"),
            periodEnd: d("2026-06-30"),
            periodLength: "annual" as const,
            accountingStandard: "ifrs" as const,
            currency: "AUD",
            unit: toDecimal(1_000_000),
            lineItems: [{ label: "Revenue", code: "revenue", value: toDecimal("123.4") }],
          },
        ],
        corporateActions: [
          { type: "split", exDate: d("2026-11-01"), from: toDecimal(1), to: toDecimal(2) },
          {
            type: "dividend",
            exDate: d("2026-09-01"),
            payDate: d("2026-09-20"),
            amount: toDecimal("0.05"),
            currency: "AUD",
            frankingPercent: toDecimal(100),
          },
        ],
      },
      "BAD.AU": { prices: [bar("2026-12-15", "1"), bar("2026-12-14", "1")] },
    },
    fx: { "USD/AUD": [{ base: "USD", quote: "AUD", date: d("2026-12-15"), rate: toDecimal("1.5234") }] },
  },
  { now: () => fixedNow },
);

const range = { from: d("2026-01-01"), to: d("2026-12-31") };

describe("FakeMarketDataProvider", () => {
  it("returns prices within the range with provenance and the raw response", async () => {
    const result = await provider.getDailyPrices(sym, { from: d("2026-12-15"), to: d("2026-12-16") });
    expect(result.data.map((b) => [b.date, b.close.toFixed()])).toEqual([
      ["2026-12-15", "1.05"],
      ["2026-12-16", "1.1"],
    ]);
    expect(result).toMatchObject({ provider: "fake", licence: "personal", retrievedAt: fixedNow });
    expect(result.raw.request).toBe("prices TST.AU 2026-12-15..2026-12-16");
    expect(JSON.parse(result.raw.body)).toHaveLength(2);
  });

  it("returns FX quotes", async () => {
    const result = await provider.getDailyFxRates("USD", "AUD", range);
    expect(result.data[0]?.rate.toFixed()).toBe("1.5234");
  });

  it("returns statements and corporate actions sorted by ex-date", async () => {
    const statements = await provider.getFinancialStatements(sym);
    expect(statements.data[0]?.lineItems[0]?.label).toBe("Revenue");
    const actions = await provider.getCorporateActions(sym, range);
    expect(actions.data.map((a) => a.type)).toEqual(["dividend", "split"]);
  });

  it("maps unknown symbols, series and other providers' symbols to typed errors", async () => {
    await expect(provider.getDailyPrices({ provider: "fake", symbol: "NOPE" }, range)).rejects.toMatchObject({
      kind: "not_found",
      retryable: false,
    });
    await expect(provider.getDailyFxRates("GBP", "AUD", range)).rejects.toBeInstanceOf(ProviderError);
    await expect(provider.getDailyPrices({ provider: "eodhd", symbol: "TST.AU" }, range)).rejects.toMatchObject({
      kind: "unsupported",
    });
  });

  it("rejects bad provider data instead of passing it on", async () => {
    await expect(provider.getDailyPrices({ provider: "fake", symbol: "BAD.AU" }, range)).rejects.toMatchObject({
      kind: "invalid_response",
    });
  });
});

describe("fakePriceSeries", () => {
  it("builds weekday bars only", () => {
    // 2026-12-11 is a Friday; 12 and 13 are the weekend.
    const bars = fakePriceSeries({ from: d("2026-12-11"), to: d("2026-12-15"), start: "2.00", step: "0.10", currency: "AUD" });
    expect(bars.map((b) => [b.date, b.close.toFixed()])).toEqual([
      ["2026-12-11", "2"],
      ["2026-12-14", "2.1"],
      ["2026-12-15", "2.2"],
    ]);
  });
});
