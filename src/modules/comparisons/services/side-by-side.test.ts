import { describe, expect, it } from "vitest";
import { Decimal, plainDate } from "@/core/finance";
import type { CatalystEvent } from "@/core/db/repositories/catalysts";
import { bestExpected, sideBySideColumn, type CompanyFacts } from "./side-by-side";

const d = plainDate;
const D = (n: string) => new Decimal(n);
const catalyst = (eventDate: string, title: string): CatalystEvent =>
  ({ id: title, securityId: "s", kind: "results", eventDate: d(eventDate), confirmed: true, title, sourceDescription: "x", sourceUrl: null, ticker: "T", securityName: "T", exchangeCode: "ASX" }) as CatalystEvent;
const base: CompanyFacts = {
  price: { close: D("8"), currency: "AUD", date: d("2026-12-18") },
  intrinsic: { securityId: "s", versionId: "v", versionNumber: 2, valuePerShare: D("10"), low: D("7"), high: D("13"), currency: "AUD", asOf: d("2026-11-01") },
  quality: null,
  opportunity: null,
  risk: null,
  dividends: [
    { exDate: d("2025-09-01"), amount: D("0.30"), currency: "AUD", frankingPercent: D("100") }, // over a year ago
    { exDate: d("2026-03-01"), amount: D("0.20"), currency: "AUD", frankingPercent: D("100") },
    { exDate: d("2026-09-01"), amount: D("0.20"), currency: "AUD", frankingPercent: D("70") },
    { exDate: d("2027-03-01"), amount: D("0.25"), currency: "AUD", frankingPercent: D("100") }, // declared, not yet ex
  ],
  catalysts: [catalyst("2026-12-01", "past"), catalyst("2027-02-20", "half-year results"), catalyst("2027-03-01", "AGM"), catalyst("2027-04-01", "drill results"), catalyst("2027-05-01", "fourth")],
};

describe("side by side column", () => {
  const c = sideBySideColumn(base, d("2026-12-20"));

  it("works out the valuation gap against the last price (hand-worked)", () => {
    // 8 / 10 - 1: the price is 20% under the value. At 15 it is 50% over.
    expect(c.valuationGap!.toFixed(4)).toBe("-0.2000");
    expect(sideBySideColumn({ ...base, price: { ...base.price!, close: D("15") } }, d("2026-12-20")).valuationGap!.toFixed(4)).toBe("0.5000");
  });

  it("sums the last 12 months' dividends and gives the yield and latest franking", () => {
    // 0.20 + 0.20 = 0.40; 0.40 / 8 = 5%; the September dividend was 70% franked.
    expect([c.trailingDividend!.toFixed(2), c.dividendYield!.toFixed(4), c.latestFranking!.toString()]).toEqual(["0.40", "0.0500", "70"]);
  });

  it("lists the next three catalysts from today", () => {
    expect(c.nextCatalysts.map((e) => e.title)).toEqual(["half-year results", "AGM", "drill results"]);
  });

  it("says why there is no gap", () => {
    expect(sideBySideColumn({ ...base, intrinsic: null }, d("2026-12-20")).valuationNote).toBe("No valuation yet");
    expect(sideBySideColumn({ ...base, price: null }, d("2026-12-20")).valuationNote).toBe("No price");
    expect(sideBySideColumn({ ...base, intrinsic: { ...base.intrinsic!, currency: "USD" } }, d("2026-12-20")).valuationNote).toBe("Valued in USD, priced in AUD");
  });
  it("compares the last price with the buy-below price (hand-worked)", () => {
    // 8 / 6.40 - 1 = 25% above the buy-below price; 8 / 10 - 1 = 20% below it.
    const above = sideBySideColumn({ ...base, buyBelow: { price: D("6.40"), currency: "AUD" } }, d("2026-12-20"));
    expect(above.buyBelow!.gap!.toFixed(4)).toBe("0.2500");
    const below = sideBySideColumn({ ...base, buyBelow: { price: D("10"), currency: "AUD" } }, d("2026-12-20"));
    expect(below.buyBelow!.gap!.toFixed(4)).toBe("-0.2000");
    expect(sideBySideColumn({ ...base, buyBelow: { price: D("10"), currency: "USD" } }, d("2026-12-20")).buyBelow!.gap).toBeNull();
    expect(c.buyBelow).toBeNull();
  });
});

describe("the company expected to return the most", () => {
  const col = (value: string | null) => ({ expected: value === null ? null : ({ expectedReturn: D(value) } as never) });
  it("needs two with an expected return, and no tie", () => {
    expect(bestExpected(new Map([["a", col("0.06")], ["b", col("0.11")], ["c", col(null)]]))?.securityId).toBe("b");
    expect(bestExpected(new Map([["a", col("0.06")], ["c", col(null)]]))).toBeNull();
    expect(bestExpected(new Map([["a", col("0.06")], ["b", col("0.06")]]))).toBeNull();
  });
});
