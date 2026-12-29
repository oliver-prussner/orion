import { describe, expect, it } from "vitest";
import { toDecimal } from "./decimal";
import { checkStatement, type CheckedStatement } from "./statement-checks";

const line = (code: string | null, value: string, label = code ?? "Other") => ({ code, label, value: toDecimal(value) });
const sheet = (lines: CheckedStatement["lines"]): CheckedStatement => ({ type: "balance_sheet", fiscalPeriod: "FY2026", lines });

describe("checkStatement: balance sheet", () => {
  it("accepts a balance sheet that balances", () => {
    const result = checkStatement(
      sheet([line("cash", "50"), line("current_assets", "120"), line("total_assets", "1000"), line("current_liabilities", "80"), line("total_liabilities", "400"), line("shareholders_equity", "600")]),
    );
    expect(result).toEqual({ errors: [], warnings: [] });
  });

  it("warns on a small gap (non-controlling interests: 1000 - 400 - 580 = 20, 2% of assets)", () => {
    const result = checkStatement(sheet([line("total_assets", "1000"), line("total_liabilities", "400"), line("shareholders_equity", "580")]));
    expect(result.errors).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("by 20");
  });

  it("refuses a gap above 10% of total assets (1000 - 400 - 450 = 150)", () => {
    const result = checkStatement(sheet([line("total_assets", "1000"), line("total_liabilities", "400"), line("shareholders_equity", "450")]));
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("by 150");
  });

  it("refuses subtotals larger than their totals", () => {
    const result = checkStatement(
      sheet([line("cash", "130"), line("current_assets", "120"), line("total_assets", "100"), line("current_liabilities", "90"), line("total_liabilities", "80")]),
    );
    expect(result.errors).toEqual([
      expect.stringContaining("cash (130) is more than total current assets (120)"),
      expect.stringContaining("total current assets (120) is more than total assets (100)"),
      expect.stringContaining("total current liabilities (90) is more than total liabilities (80)"),
    ]);
  });

  it("needs total assets", () => {
    expect(checkStatement(sheet([line("cash", "1")])).errors).toEqual([expect.stringContaining("total assets are missing")]);
  });
});

describe("checkStatement: line codes", () => {
  it("refuses unknown codes, codes on the wrong statement and repeated codes", () => {
    const result = checkStatement(sheet([line("total_assets", "10"), line("made_up", "1"), line("revenue", "5"), line("total_assets", "10")]));
    expect(result.errors).toEqual([
      expect.stringContaining('"made_up" is not one of'),
      expect.stringContaining('"revenue" belongs on the income statement'),
      expect.stringContaining('"total_assets" is used on more than one line'),
    ]);
  });

  it("ignores lines without a code", () => {
    expect(checkStatement(sheet([line("total_assets", "10"), line(null, "-3", "Other reserves")])).errors).toEqual([]);
  });
});

describe("checkStatement: income statement and cash flow", () => {
  it("warns when profit before tax less tax is not net income (100 - 30 = 70, reported 65)", () => {
    const result = checkStatement({
      type: "income",
      fiscalPeriod: "FY2026",
      lines: [line("revenue", "500"), line("pretax_income", "100"), line("income_tax", "30"), line("net_income", "65")],
    });
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([expect.stringContaining("(70) is not net income (65)")]);
  });

  it("warns when revenue or net income are not marked", () => {
    const result = checkStatement({ type: "income", fiscalPeriod: "FY2026", lines: [line(null, "1", "Other income")] });
    expect(result.warnings).toHaveLength(2);
  });

  it("refuses negative capital expenditure and dividends (Orion stores them positive)", () => {
    const result = checkStatement({
      type: "cash_flow",
      fiscalPeriod: "FY2026",
      lines: [line("operating_cash_flow", "80"), line("capital_expenditure", "-20"), line("dividends_paid", "-10")],
    });
    expect(result.errors).toHaveLength(2);
  });
});

describe("checkStatement: share counts", () => {
  const income = (shares: string, unit: string): CheckedStatement => ({
    type: "income",
    fiscalPeriod: "FY2026",
    unit: toDecimal(unit),
    lines: [line("revenue", "100"), line("net_income", "10"), line("diluted_shares", shares)],
  });

  it("accepts a count in the file's unit (104652.29 thousand = 104.7 million shares)", () => {
    expect(checkStatement(income("104652.29", "1000")).errors).toEqual([]);
    expect(checkStatement(income("25070000000", "1")).errors).toEqual([]); // whole shares, whole dollars
  });

  it("refuses whole shares in a file in thousands (104,652,290 x 1000 = 104.7 billion)", () => {
    expect(checkStatement(income("104652290", "1000")).errors[0]).toContain("not in the file's unit");
  });
});
