import { describe, expect, it } from "vitest";
import { currency } from "./currency";
import { plainDate as d } from "./dates";
import { toDecimal } from "./decimal";
import { quarterTrends, quarterTurn, withFourthQuarters } from "./quarters";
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
