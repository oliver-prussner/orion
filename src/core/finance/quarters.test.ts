import { describe, expect, it } from "vitest";
import { currency } from "./currency";
import { plainDate as d } from "./dates";
import { toDecimal } from "./decimal";
import { lastFourQuarters, quarterTrends, quarterTurn, withFourthQuarters } from "./quarters";
import type { ReportedPeriod } from "./ratios";

// Made-up company with a December year.
const USD = currency("USD");
const period = (periodLength: "quarter" | "annual", fiscalPeriod: string, end: string, revenue: string, operating: string | null): ReportedPeriod => ({
  fiscalPeriod,
  periodEnd: d(end),
  periodLength,
  currency: USD,
  lines: { revenue: toDecimal(revenue), ...(operating === null ? {} : { operating_income: toDecimal(operating) }) },
});
const year2025 = [
  period("quarter", "Q1 FY2025", "2025-03-31", "100", "10"),
  period("quarter", "Q2 FY2025", "2025-06-30", "100", "10"),
  period("quarter", "Q3 FY2025", "2025-09-30", "100", "10"),
  period("annual", "FY2025", "2025-12-31", "420", "45"),
];

describe("withFourthQuarters", () => {
  it("works out the fourth quarter as the year less the other three", () => {
    const q4 = withFourthQuarters(year2025).at(-1)!;
    // 420 - 300 = 120; 45 - 30 = 15.
    expect(q4).toMatchObject({ fiscalPeriod: "Q4 FY2025", periodEnd: "2025-12-31", derived: true });
    expect([q4.lines.revenue!.toString(), q4.lines.operating_income!.toString()]).toEqual(["120", "15"]);
  });

  it("does not guess when a quarter or a line is missing, or the sums do not fit", () => {
    expect(withFourthQuarters(year2025.slice(1)).some((q) => q.derived)).toBe(false);
    const noOperating = [...year2025.slice(0, 3), period("annual", "FY2025", "2025-12-31", "420", null)];
    expect(withFourthQuarters(noOperating).at(-1)!.lines.operating_income).toBeUndefined();
    expect(withFourthQuarters([...year2025.slice(0, 3), period("annual", "FY2025", "2025-12-31", "290", "45")]).some((q) => q.derived)).toBe(false);
  });

  it("keeps a fourth quarter the company states itself", () => {
    const stated = withFourthQuarters([...year2025, period("quarter", "Quarter to 2025-12-31", "2025-12-31", "121", "16")]);
    expect(stated.filter((q) => q.periodEnd === "2025-12-31")).toMatchObject([{ derived: false }]);
  });
});

describe("quarterTrends and quarterTurn", () => {
  const with2026 = (q1: [string, string], q2: [string, string]) => quarterTrends([...year2025, period("quarter", "Q1 FY2026", "2026-03-31", ...q1), period("quarter", "Q2 FY2026", "2026-06-30", ...q2)]);

  it("compares each quarter with the same one a year earlier", () => {
    const t = with2026(["110", "11"], ["120", "18"]).at(-1)!;
    // 120/100 - 1 = 20%; 18/120 = 15% against 10/100 = 10%.
    expect([t.revenueGrowth, t.operatingMargin, t.marginChange].map((v) => v!.toString())).toEqual(["0.2", "0.15", "0.05"]);
    expect(quarterTrends(year2025)[0]).toMatchObject({ revenueGrowth: null, marginChange: null });
  });

  it("finds a turn only when growth and margin both move enough, the same way", () => {
    const day = d("2026-08-15");
    expect(quarterTurn(with2026(["110", "11"], ["120", "18"]), day)).toMatchObject({ direction: "up" });
    // Growth from 20% to 5% and the margin from 10% to 4%.
    expect(quarterTurn(with2026(["120", "12"], ["105", "4.2"]), day)).toMatchObject({ direction: "down" });
    // Growth speeds up but the margin hardly moves; growth speeds up from a fall to only 5%.
    expect(quarterTurn(with2026(["110", "11"], ["120", "14"]), day)).toBeNull();
    expect(quarterTurn(with2026(["90", "9"], ["105", "15"]), day)).toBeNull();
  });

  it("ignores a change that is small beside fast growth", () => {
    const day = d("2026-08-15");
    // 60% to 54% is a tenth of the growth; 60% to 45% is a quarter of it.
    expect(quarterTurn(with2026(["160", "16"], ["154", "7.7"]), day)).toBeNull();
    expect(quarterTurn(with2026(["160", "16"], ["145", "7.25"]), day)).toMatchObject({ direction: "down" });
  });

  it("says nothing about an old quarter or one with a gap before it", () => {
    const turned = with2026(["110", "11"], ["120", "18"]);
    expect(quarterTurn(turned, d("2026-10-08"))).not.toBeNull();
    expect(quarterTurn(turned, d("2026-10-09"))).toBeNull();
    expect(quarterTurn(turned.filter((q) => q.periodEnd !== "2026-03-31"), d("2026-08-15"))).toBeNull();
    expect(quarterTurn([], d("2026-08-15"))).toBeNull();
  });
});

describe("lastFourQuarters (D-114)", () => {
  const next = [period("quarter", "Q1 FY2026", "2026-03-31", "90", "5"), period("quarter", "Q2 FY2026", "2026-06-30", "81", "1")];

  it("adds up the four quarters that run past the last full year", () => {
    // 100 + 120 (420 less 300) + 90 + 81 = 391, 6.9% below 420; 10 + 15 + 5 + 1 = 31 against 45.
    const four = lastFourQuarters([...year2025, ...next])!;
    expect(four).toMatchObject({ periodEnd: "2026-06-30", year: { fiscalPeriod: "FY2025" } });
    expect([four.lines.revenue, four.lines.operating_income, four.revenueChange?.toFixed(4), four.operatingChange?.toFixed(4)].map(String)).toEqual(["391", "31", "-0.0690", "-0.3111"]);
    expect(four.lines.net_income).toBeUndefined();
  });

  it("is null when they are the year itself, one is missing, or a year of accounts is", () => {
    expect(lastFourQuarters(year2025)).toBeNull();
    expect(lastFourQuarters([...year2025, next[1]!])).toBeNull();
    expect(lastFourQuarters([...year2025, ...next, period("quarter", "Q3 FY2026", "2026-09-30", "80", "1"), period("quarter", "Q4 FY2026", "2026-12-31", "80", "1")])).toBeNull();
  });

  it("gives no profit change against a year that made none", () => {
    const lossYear = [...year2025.slice(0, 3), period("annual", "FY2025", "2025-12-31", "420", "-5")];
    expect(lastFourQuarters([...lossYear, ...next])).toMatchObject({ operatingChange: null });
  });
});
