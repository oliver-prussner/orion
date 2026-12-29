import { describe, expect, it } from "vitest";
import { plainDate, toDecimal, type ReportedPeriod } from "@/core/finance";
import { mispricedFigures, rankMispriced, type MispricedCompany } from "./mispriced";

const period = (year: number, lines: Record<string, number>): ReportedPeriod => ({
  fiscalPeriod: `CY${year}`,
  periodEnd: plainDate(`${year}-12-31`),
  periodLength: "annual",
  currency: "USD",
  lines: Object.fromEntries(Object.entries(lines).map(([k, v]) => [k, toDecimal(v)])),
});
const prior = { revenue: 80e6, operating_income: -4e6, operating_cash_flow: -2e6, capital_expenditure: 3e6, diluted_shares: 10e6 };
const latest = { revenue: 100e6, operating_income: 10e6, operating_cash_flow: 12e6, capital_expenditure: 2e6, cash: 30e6, long_term_debt: 10e6, diluted_shares: 10e6 };
const figures = (over: Partial<Record<keyof typeof latest, number>> = {}, price = 12, publicFloat: number | null = null, before: Record<string, number> = prior) =>
  mispricedFigures({ periods: [period(2024, before), period(2025, { ...latest, ...over })], price: toDecimal(price), priceChange: toDecimal("-0.5"), publicFloat: publicFloat === null ? null : toDecimal(publicFloat) });

describe("mispricedFigures", () => {
  it("sets the accounts against the price (hand-worked)", () => {
    // 10m shares at $12 = $120m; less $30m cash plus $10m debt = $100m.
    const f = figures()!;
    expect([f.marketValue, f.enterpriseValue, f.profitYield, f.salesYield, f.growth, f.margin, f.marginChange, f.dilution].map((d) => d!.toString())).toEqual(["120000000", "100000000", "0.1", "1", "0.25", "0.1", "0.15", "0"]);
    expect(f.cashYield!.toFixed(4)).toBe("0.0833"); // 10 / 120
    expect(f.netCash).toBe(true);
  });

  it("leaves out companies outside the size searched, and share counts or sales that can't be right", () => {
    expect(figures({}, 4)).toBeNull(); // $40m
    expect(figures({}, 600)).toBeNull(); // $6bn
    expect(figures({}, 12, 1e9)).toBeNull(); // float eight times the market value
    expect(figures({ operating_income: 150e6 })).toBeNull();
  });

  it("does not guess what is missing", () => {
    const f = mispricedFigures({ periods: [period(2025, { revenue: 100e6, diluted_shares: 10e6 })], price: toDecimal(12), priceChange: null, publicFloat: null })!;
    expect([f.enterpriseValue, f.profitYield, f.growth, f.marginChange, f.netCash, f.dilution]).toEqual([null, null, null, null, null, null]);
  });
});

describe("rankMispriced", () => {
  const company = (cik: string, f: ReturnType<typeof figures>): MispricedCompany => ({ cik, figures: f! });
  it("ranks only companies that pass, the cheapest first", () => {
    const list = [company("dear", figures({}, 40)), company("cheap", figures({}, 10)), company("loss", figures({ operating_income: -5e6 }))];
    expect(rankMispriced("cheap_profit", list).map((c) => c.cik)).toEqual(["cheap", "dear"]);
    // "loss" lost as much for each dollar of sales as the year before, so it is not turning.
    expect(rankMispriced("turnaround", list).map((c) => c.cik)).toEqual(["cheap", "dear"]);
  });

  it("averages the places when a rule ranks by two figures", () => {
    // cheapest / middle / fastest: yield places 0, 1, 2; growth places 2, 0, 1 -> middle first.
    const list = [company("a", figures({ revenue: 90e6 }, 10)), company("b", figures({ revenue: 130e6 }, 12)), company("c", figures({ revenue: 110e6 }, 20))];
    expect(rankMispriced("cheap_growth", list).map((c) => c.cik)).toEqual(["b", "a", "c"]);
  });
});
