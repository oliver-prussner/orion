import { describe, expect, it } from "vitest";
import { toDecimal } from "@/core/finance";
import type { LatestQuarter } from "@/core/research/latest-quarter";
import type { PriceCheck } from "@/core/research/price-check";
import { foundFigures } from "./found-figures";

const d = toDecimal;
const check = { fiscalPeriod: "FY2025", marketValue: d(100), currency: "USD", pe: d("20.4"), lossMaking: false, cashYield: d("0.061"), priceDate: "2026-12-28" } as PriceCheck;
const latest = (over: object = {}) =>
  ({
    quarter: { revenueGrowth: d("0.05"), marginChange: d("-0.06") },
    turned: "down",
    lastFour: { lines: { operating_income: d(24) }, year: { fiscalPeriod: "FY2025" }, revenueChange: d("-0.1"), operatingChange: d("-0.4") },
    ...over,
  }) as unknown as LatestQuarter;

/** The spaces that never break, as plain ones. */
const figures = (...args: Parameters<typeof foundFigures>) => foundFigures(...args).map((f) => ({ ...f, value: f.value.replaceAll("\u00a0", " ") }));

describe("foundFigures", () => {
  it("gives price, cash and sales as short figures", () => {
    expect(figures(check, latest())).toEqual([
      { label: "Price to FY2025 profit", value: "20 times" },
      { label: "Spare cash", value: "6.1% of price" },
      { label: "Last four quarters", value: "Sales −10%, profit −40%", note: "against FY2025" },
      { label: "Newest quarter", value: "Sales +5%, margin −6 pts", note: "slowing down" },
    ]);
  });

  it("says a loss is a loss, in the year and since", () => {
    const now = latest({ lastFour: { lines: { operating_income: d(-5) }, year: { fiscalPeriod: "FY2025" }, revenueChange: d("0.001"), operatingChange: d("-1.2") } });
    expect(figures({ ...check, pe: null, lossMaking: true, cashYield: d("-0.02") } as PriceCheck, now).map((f) => f.value)).toEqual(["Made a loss", "Spent more than it made", "Sales 0%, now making a loss", "Sales +5%, margin −6 pts"]);
  });

  it("leaves out what is not known", () => {
    expect(figures({ missing: "Its price arrives overnight." }, undefined)).toEqual([]);
    expect(figures(undefined, latest({ lastFour: null, turned: null, quarter: { revenueGrowth: d("0.2"), marginChange: null } }))).toEqual([{ label: "Newest quarter", value: "Sales +20%", note: "on a year earlier" }]);
  });
});
