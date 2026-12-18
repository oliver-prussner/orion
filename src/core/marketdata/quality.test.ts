import { describe, expect, it } from "vitest";
import { plainDate, toDecimal as d } from "@/core/finance";
import { checkPrices, checkStatements } from "./quality";

const day = plainDate;
const closes = (rows: [string, string][]) => rows.map(([date, close]) => ({ date: day(date), close: d(close) }));

describe("checkPrices", () => {
  it("flags a move over 40% with no split, and leaves 40% exactly alone", () => {
    const series = closes([
      ["2026-12-01", "10.00"],
      ["2026-12-02", "14.00"], // +40%: not over
      ["2026-12-03", "7.00"], // -50%: flagged
    ]);
    const findings = checkPrices("s1", series);
    expect(findings.map((f) => [f.check, f.subjectDate])).toEqual([["price_jump", "2026-12-03"]]);
    expect(findings[0]!.detail).toBe("Close moved -50% (14 on 2026-12-02 to 7) with no split recorded. Check for a split, consolidation or bad price.");
  });

  it("accepts a jump within three days of a split", () => {
    const series = closes([
      ["2026-08-28", "400"],
      ["2026-08-31", "100"],
    ]);
    expect(checkPrices("s1", series, [day("2026-08-31")])).toEqual([]);
    // A split four days before the jump day does not explain it.
    expect(checkPrices("s1", series, [day("2026-08-27")])).toHaveLength(1);
  });

  it("flags more than 7 days without a close, but not a long weekend", () => {
    const series = closes([
      ["2026-12-24", "10"],
      ["2026-12-29", "10"], // 5 days over Christmas: fine
      ["2027-01-08", "10"], // 10 days: gap
    ]);
    expect(checkPrices("s1", series).map((f) => f.detail)).toEqual(["No closes for 10 days, from 2026-12-29 to 2027-01-08."]);
  });
});

describe("checkStatements", () => {
  const sheet = (lines: Record<string, string>) => ({
    type: "balance_sheet",
    fiscalPeriod: "FY2026",
    periodEnd: day("2026-06-30"),
    lineItems: Object.entries(lines).map(([code, value]) => ({ code, value: d(value) })),
  });

  it("passes a sheet that adds up, including a small non-controlling interest", () => {
    // 1000 = 600 + 380 (+ 20 minorities): 2% off, within 10%.
    expect(checkStatements("s1", [sheet({ total_assets: "1000", current_assets: "300", cash: "100", total_liabilities: "600", current_liabilities: "200", shareholders_equity: "380" })])).toEqual([]);
  });

  it("flags parts larger than totals and sheets more than 10% out of balance", () => {
    const findings = checkStatements("s1", [sheet({ total_assets: "1000", current_assets: "1200", cash: "100", total_liabilities: "500", shareholders_equity: "300" })]);
    expect(findings.map((f) => [f.check, f.detail])).toEqual([
      ["statement_parts", "FY2026: Current assets (1200) are more than total assets (1000)."],
      // 1000 - 800 = 200, 20% of assets.
      ["balance_sheet", "FY2026: total assets (1000) differ from liabilities plus equity (800) by 20%."],
    ]);
    // Income statements are not checked.
    expect(checkStatements("s1", [{ ...sheet({ total_assets: "1" }), type: "income" }])).toEqual([]);
  });
});
