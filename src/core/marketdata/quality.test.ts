import { describe, expect, it } from "vitest";
import { plainDate, toDecimal as d } from "@/core/finance";
import { checkPrices, checkStatements } from "./quality";

const day = plainDate;
const closes = (rows: [string, string][]) => rows.map(([date, close]) => ({ date: day(date), close: d(close) }));

describe("checkPrices", () => {
  it("flags a move of 25% or more with no split", () => {
    const series = closes([
      ["2026-12-01", "10.00"],
      ["2026-12-02", "12.40"], // +24%: not enough
      ["2026-12-03", "6.20"], // -50%: flagged
    ]);
    const findings = checkPrices("s1", series);
    expect(findings.map((f) => [f.check, f.subjectDate])).toEqual([["price_jump", "2026-12-03"]]);
    expect(findings[0]!.detail).toBe("Close moved -50% (12.4 on 2026-12-02 to 6.2) with no split recorded. Check for a split, consolidation or bad price.");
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

  describe("a jump on unusual trading", () => {
    // Five ordinary days at 10.00 on 1,000 shares, a halt, then the jump day.
    const withJump = (close: string, volume: string | null) => [
      ...["01", "02", "03", "04", "07"].map((n) => ({ date: day(`2026-12-${n}`), close: d("10"), volume: d("1000") })),
      { date: day("2026-12-08"), close: d("10"), volume: d("0") },
      { date: day("2026-12-09"), close: d(close), volume: volume === null ? null : d(volume) },
    ];

    it("accepts real news: many more shares and much more money than usual", () => {
      expect(checkPrices("s1", withJump("5", "6000"))).toEqual([]); // 6x the shares, 3x the money
      expect(checkPrices("s1", withJump("15", "3000"))).toEqual([]); // 3x the shares, 4.5x the money
    });

    it("still flags an unrecorded split, a mistyped price, ordinary trading and unknown volume", () => {
      expect(checkPrices("s1", withJump("1", "10000"))).toHaveLength(1); // 10-for-1: 10x the shares, same money
      expect(checkPrices("s1", withJump("100", "1000"))).toHaveLength(1); // same shares, 10x the money
      expect(checkPrices("s1", withJump("5", "3900"))).toHaveLength(1); // 1.95x the money
      expect(checkPrices("s1", withJump("5", null))).toHaveLength(1);
    });

    it("needs five earlier trading days to know what is usual", () => {
      expect(checkPrices("s1", withJump("5", "6000").slice(1))).toHaveLength(1);
    });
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

  it("counts minority interests and redeemable preferred shares in the balance (D-150)", () => {
    // 1000 = 600 + 100 + 300 held by others.
    const parts = { total_assets: "1000", total_liabilities: "600", shareholders_equity: "100" };
    expect(checkStatements("s1", [sheet({ ...parts, other_equity_claims: "300" })])).toEqual([]);
    expect(checkStatements("s1", [sheet({ ...parts, other_equity_claims: "50" })]).map((f) => f.detail)).toEqual(["FY2026: total assets (1000) differ from liabilities plus equity and outside owners' share (750) by 25%."]);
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
