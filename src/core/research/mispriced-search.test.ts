import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import { epochDay } from "@/core/marketdata";
import { priceCompany, type PriceCompanyInput } from "./mispriced-search";
import type { PriceSeries } from "./signal-backtest";
import type { UniverseFigure } from "./universe";

const figure = (metric: UniverseFigure["metric"], concept: string, year: number, value: number): UniverseFigure => ({ cik: "1", metric, concept, period: `CY${year}`, periodEnd: plainDate(`${year}-12-31`), value: toDecimal(value) });
const figures = [2024, 2025].flatMap((y) => [figure("revenue", "Revenues", y, 100e6), figure("diluted_shares", "WeightedAverageNumberOfDilutedSharesOutstanding", y, 10e6)]);
const series = (rows: [string, number][], breaks: PriceSeries["breaks"] = []): PriceSeries => ({ days: rows.map(([d]) => epochDay(d)), prices: rows.map(([, p]) => p * 10_000), breaks });
const prices = series([["2025-06-20", 20], ["2026-06-20", 10], ["2026-07-02", 12]]);
const run = (over: Partial<PriceCompanyInput> = {}) => priceCompany({ cik: "1", figures, series: prices, on: plainDate("2026-07-01"), year: 2025, publicFloat: null, price: "next", ...over });
const value = (r: ReturnType<typeof run>) => (typeof r === "string" ? r : [r.figures.marketValue.toString(), r.figures.priceChange?.toFixed(2) ?? null]);

describe("priceCompany", () => {
  it("buys at the next price in a test and never looks past the day in a live search", () => {
    expect(value(run())).toEqual(["120000000", "-0.40"]);
    expect(value(run({ price: "last" }))).toEqual(["100000000", "-0.50"]);
  });

  it("uses only accounts public by the day", () => {
    expect(run({ on: plainDate("2026-03-01") })).toBe("accounts");
    expect(run({ year: 2026 })).toBe("accounts");
  });

  it("says when there is no recent price or the company is outside the size searched", () => {
    expect(run({ series: null })).toBe("price");
    expect(run({ on: plainDate("2026-12-01"), price: "last" })).toBe("price");
    expect(run({ series: series([["2026-07-02", 1000]]) })).toBe("figures");
  });

  it("counts a split since the accounts, so the company doesn't look half its size", () => {
    const split = series([["2026-03-02", 24], ["2026-03-03", 12], ["2026-07-02", 12]], [{ at: 1, multiplier: toDecimal(2) }]);
    expect(value(run({ series: split }))).toEqual(["240000000", null]);
  });
});
