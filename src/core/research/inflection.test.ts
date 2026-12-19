import { describe, expect, it } from "vitest";
import { plainDate, toDecimal, type ReportedPeriod, type StandardLineCode } from "@/core/finance";
import { inflectionCompany, rankInflections, withInsiderBuying } from "./inflection";

// Made-up company figures in US$ millions (scaled to dollars).
const year = (y: number, lines: Partial<Record<StandardLineCode, number>>): ReportedPeriod => ({
  fiscalPeriod: `CY${y}`,
  periodEnd: plainDate(`${y}-12-31`),
  periodLength: "annual",
  currency: "USD",
  lines: Object.fromEntries(Object.entries(lines).map(([k, v]) => [k, toDecimal(String(v * 1_000_000))])),
});
const asOf = plainDate("2026-12-05");

describe("inflectionCompany", () => {
  it("passes all four checks on a business turning up", () => {
    // Growth 5% -> 25%; margin 4% -> 10%; FCF -5 -> +20; shares 100 -> 95 (-5%).
    const r = inflectionCompany(
      "1",
      [
        year(2023, { revenue: 400 }),
        year(2024, { revenue: 420, operating_income: 16.8, operating_cash_flow: 15, capital_expenditure: 20, diluted_shares: 100 }),
        year(2025, { revenue: 525, operating_income: 52.5, operating_cash_flow: 45, capital_expenditure: 25, diluted_shares: 95 }),
      ],
      asOf,
    )!;
    expect(r.passed).toEqual(["revenue_acceleration", "margin_expansion", "fcf_turned_positive", "share_count_falling"]);
    expect(r.revenueGrowth!.toString()).toBe("0.25");
    expect(r.lines).toEqual(["Revenue growth 5.0% -> 25.0%", "Operating margin 4.0% -> 10.0%", "Free cash flow turned positive (US$-5m -> US$20m)", "Diluted shares -5.0%"]);
  });

  it("needs two checks; one is not enough, and steady growth is not acceleration", () => {
    const steady = [
      year(2023, { revenue: 400 }),
      year(2024, { revenue: 480, operating_income: 48 }),
      year(2025, { revenue: 576, operating_income: 75 }), // growth 20% both years; margin 10% -> 13%
    ];
    expect(inflectionCompany("2", steady, asOf)).toBeNull();
  });

  it("leaves out small companies and years not yet known", () => {
    const small = [year(2024, { revenue: 20, operating_income: 0, operating_cash_flow: -1, capital_expenditure: 0 }), year(2025, { revenue: 30, operating_income: 3, operating_cash_flow: 2, capital_expenditure: 0 })];
    expect(inflectionCompany("3", small, asOf)).toBeNull();
    const fine = [year(2024, { revenue: 200, operating_income: 0, operating_cash_flow: -1, capital_expenditure: 0 }), year(2025, { revenue: 230, operating_income: 23, operating_cash_flow: 5, capital_expenditure: 1 })];
    expect(inflectionCompany("4", fine, asOf)!.passed).toEqual(["margin_expansion", "fcf_turned_positive"]);
    expect(inflectionCompany("4", fine, plainDate("2025-06-30"))).toBeNull();
  });

  it("ranks by checks passed, then revenue growth", () => {
    const a = { cik: "a", passed: ["margin_expansion", "fcf_turned_positive"], revenueGrowth: toDecimal("0.5"), revenue: toDecimal(1) };
    const b = { cik: "b", passed: ["margin_expansion", "fcf_turned_positive", "share_count_falling"], revenueGrowth: toDecimal("0.1"), revenue: toDecimal(1) };
    const c = { cik: "c", passed: ["margin_expansion", "fcf_turned_positive"], revenueGrowth: toDecimal("0.9"), revenue: toDecimal(1) };
    expect(rankInflections([a, b, c] as never).map((r) => r.cik)).toEqual(["b", "c", "a"]);
  });
});

describe("withInsiderBuying", () => {
  const base = { cik: "9", passed: ["margin_expansion", "fcf_turned_positive"], measured: ["margin_expansion", "fcf_turned_positive"], revenue: toDecimal(1), revenueGrowth: null, period: "CY2025", periodEnd: plainDate("2025-12-31"), lines: [] } as never;

  it("adds the check at US$100k of on-market buys, measures it below that, and skips it when unreadable", () => {
    expect(withInsiderBuying(base, toDecimal("250000"))).toMatchObject({
      passed: ["margin_expansion", "fcf_turned_positive", "insider_buying"],
      lines: ["Insiders bought about US$250k on market in the last 90 days"],
    });
    expect(withInsiderBuying(base, toDecimal("99999"))).toMatchObject({ passed: ["margin_expansion", "fcf_turned_positive"], measured: ["margin_expansion", "fcf_turned_positive", "insider_buying"] });
    expect(withInsiderBuying(base, null)).toBe(base);
  });
});
