import { describe, expect, it } from "vitest";
import { currency } from "./currency";
import { plainDate } from "./dates";
import { toDecimal } from "./decimal";
import { outcomesFromStatements } from "./outcomes";
import type { StatementInput } from "./ratios";

const AUD = currency("AUD");
const statement = (type: StatementInput["type"], fiscalPeriod: string, periodEnd: string, lines: Record<string, string>, extra: Partial<StatementInput> = {}): StatementInput => ({
  type,
  fiscalPeriod,
  periodEnd: plainDate(periodEnd),
  periodLength: "annual",
  currency: AUD,
  unit: toDecimal("1000000"),
  lineItems: Object.entries(lines).map(([code, value]) => ({ code, value: toDecimal(value) })),
  ...extra,
});

describe("outcomesFromStatements", () => {
  it("takes revenue, EBIT and operating cash flow less capex, in whole units", () => {
    const out = outcomesFromStatements([
      statement("income", "FY2026", "2026-06-30", { revenue: "110.5", operating_income: "22.1" }),
      statement("cash_flow", "FY2026", "2026-06-30", { operating_cash_flow: "18", capital_expenditure: "5.5" }),
    ]);
    expect(out.map((o) => [o.metric, o.value.toString()])).toEqual([
      ["revenue", "110500000"],
      ["ebit", "22100000"],
      // 18m - 5.5m = 12.5m
      ["free_cash_flow", "12500000"],
    ]);
    expect(out[2]).toMatchObject({ fiscalPeriod: "FY2026", periodEnd: "2026-06-30", currency: "AUD", lines: { operating_cash_flow: "18000000", capital_expenditure: "5500000" } });
  });

  it("shows the lines behind an EBIT that Orion worked out", () => {
    const [ebit] = outcomesFromStatements([statement("income", "FY2026", "2026-06-30", { pretax_income: "50", interest_expense: "4", interest_income: "6", investment_gains: "18" })]);
    // 50 + 4 - 6 - 18 = 30
    expect(ebit).toMatchObject({ metric: "ebit", lines: { pretax_income: "50000000", interest_expense: "4000000", interest_income: "6000000", investment_gains: "18000000" } });
    expect(ebit!.value.toString()).toBe("30000000");
  });

  it("leaves out free cash flow when capex is negative, the same rule as the ratios (one sign convention)", () => {
    const out = outcomesFromStatements([statement("cash_flow", "FY2026", "2026-06-30", { operating_cash_flow: "18", capital_expenditure: "-5.5" })]);
    expect(out).toEqual([]);
  });

  it("leaves out a metric whose lines were not reported, and ignores half years", () => {
    const out = outcomesFromStatements([
      statement("income", "FY2025", "2025-06-30", { revenue: "100" }),
      statement("cash_flow", "FY2025", "2025-06-30", { operating_cash_flow: "15" }),
      statement("income", "1H FY2026", "2025-12-31", { revenue: "60", operating_income: "9" }, { periodLength: "half_year" }),
    ]);
    expect(out.map((o) => `${o.fiscalPeriod} ${o.metric}`)).toEqual(["FY2025 revenue"]);
  });

  it("returns periods oldest first", () => {
    const out = outcomesFromStatements([
      statement("income", "FY2026", "2026-06-30", { revenue: "2" }),
      statement("income", "FY2025", "2025-06-30", { revenue: "1" }),
    ]);
    expect(out.map((o) => o.fiscalPeriod)).toEqual(["FY2025", "FY2026"]);
  });
});
