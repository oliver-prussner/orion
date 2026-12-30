import { describe, expect, it } from "vitest";
import { plainDate, toDecimal, type ReportedPeriod } from "@/core/finance";
import { exampleValuationInputs } from "./example-inputs";
import { runValuation } from "./inputs";
import { companyHistory, marketImpliedExpectations, priceNow } from "./market-implied";

const d = toDecimal;
// Made-up company: revenue 100 growing 10% a year, operating income 20% of revenue.
const period = (year: number, revenue: string): ReportedPeriod => ({
  fiscalPeriod: `FY${year}`,
  periodEnd: plainDate(`${year}-06-30`),
  periodLength: "annual",
  currency: "AUD",
  lines: { revenue: d(revenue), operating_income: d(revenue).times("0.2") },
});
const periods = [period(2021, "100"), period(2022, "110"), period(2023, "121"), period(2024, "133.1"), period(2025, "146.41"), period(2026, "161.051")];

describe("companyHistory", () => {
  it("gives compound revenue growth and the average EBIT margin (hand-worked)", () => {
    const h = companyHistory([...periods].reverse());
    expect(h.revenueGrowth).toMatchObject({ years: 5, span: "FY2021 to FY2026" });
    expect(h.revenueGrowth!.value.toFixed(6)).toBe("0.100000");
    expect(h.ebitMargin).toMatchObject({ years: 5, span: "FY2022 to FY2026" });
    expect(h.ebitMargin!.value.toFixed(6)).toBe("0.200000");
  });

  it("needs three years of growth and three margins before it says anything", () => {
    // Three periods span two years of growth but give three margins.
    const three = companyHistory(periods.slice(0, 3));
    expect(three.revenueGrowth).toBeNull();
    expect(three.ebitMargin?.years).toBe(3);
    expect(companyHistory(periods.slice(0, 2))).toEqual({ revenueGrowth: null, ebitMargin: null });
  });
});

describe("marketImpliedExpectations", () => {
  it("matches the stored reverse DCF at the valuation's own price and says it in words", () => {
    const outputs = runValuation(exampleValuationInputs);
    const stored = outputs.price!.reverse!.revenueGrowth;
    if ("error" in stored) throw new Error(stored.error);
    const m = marketImpliedExpectations(exampleValuationInputs, d(outputs.price!.price), plainDate("2026-12-15"), companyHistory(periods));
    if ("error" in m.growth) throw new Error(m.growth.error);
    expect(m.growth.implied.toFixed(8)).toBe(d(stored.implied).toFixed(8));
    expect(m.growth.base.toFixed(8)).toBe(d(stored.entered).toFixed(8));
    expect(m.growthSentence).toMatch(/^At \$12\.00 \(2026-12-15\) the price assumes -?\d+\.\d% revenue growth a year for \d+ years, against \d+\.\d% in your most likely case; the company grew revenue 10\.0% a year over the last 5 years \(FY2021 to FY2026\)\.$/);
    expect(m.sentences[1]).toMatch(/averaged 20\.0% over 5 years/);
  });

  it("a higher price needs more growth", () => {
    const low = marketImpliedExpectations(exampleValuationInputs, d(12), plainDate("2026-12-15"), { revenueGrowth: null, ebitMargin: null });
    const high = marketImpliedExpectations(exampleValuationInputs, d(15), plainDate("2026-12-18"), { revenueGrowth: null, ebitMargin: null });
    if ("error" in low.growth || "error" in high.growth) throw new Error("no fit");
    expect(high.growth.implied.greaterThan(low.growth.implied)).toBe(true);
    expect(high.growthSentence).toMatch(/no stored history to compare with/);
  });
});

describe("priceNow", () => {
  const valuation = { currency: "AUD", asOf: plainDate("2026-12-16"), price: { price: "12", priceDate: "2026-12-15" } };
  it("uses a newer close in the same currency, else the valuation's price", () => {
    expect(priceNow(valuation, { date: plainDate("2026-12-18"), close: d(15), currency: "AUD" })).toMatchObject({ date: "2026-12-18", fromClose: true });
    expect(priceNow(valuation, { date: plainDate("2026-12-15"), close: d(15), currency: "AUD" })).toMatchObject({ date: "2026-12-15", fromClose: false });
    expect(priceNow(valuation, { date: plainDate("2026-12-18"), close: d(15), currency: "USD" })!.price.toString()).toBe("12");
    // A price asked about ("what if it fell to X") is used on the valuation's own price date too.
    expect(priceNow(valuation, { date: plainDate("2026-12-15"), close: d(15), currency: "AUD", assumed: true })).toMatchObject({ date: "2026-12-15", fromClose: true });
    expect(priceNow({ ...valuation, price: null }, null)).toBeNull();
  });
});
