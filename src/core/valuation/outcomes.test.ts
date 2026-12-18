import { describe, expect, it } from "vitest";
import { plainDate, toDecimal, type StatementInput } from "@/core/finance";
import { outcomesFromStatements } from "./outcomes";

const statement = (type: StatementInput["type"], end: string, lines: Record<string, string>, unit = "1"): StatementInput & { provider: string; retrievedAt: Date } => ({
  type,
  fiscalPeriod: `FY${end.slice(0, 4)}`,
  periodEnd: plainDate(end),
  periodLength: "annual",
  currency: "USD",
  unit: toDecimal(unit),
  lineItems: Object.entries(lines).map(([code, value]) => ({ code, value: toDecimal(value) })),
  provider: "sec_edgar",
  retrievedAt: new Date("2026-12-18T01:00:00Z"),
});

describe("outcomesFromStatements", () => {
  it("measures revenue, EBIT and free cash flow as the DCF forecasts them", () => {
    const out = outcomesFromStatements([
      statement("income", "2025-12-31", { revenue: "1200", operating_income: "300" }, "1000000"),
      statement("cash_flow", "2025-12-31", { operating_cash_flow: "250", capital_expenditure: "70" }, "1000000"),
    ]);
    expect(out.map((o) => [o.fiscalPeriod, o.metric, o.value.toString(), o.currency])).toEqual([
      ["FY2025", "revenue", "1200000000", "USD"],
      ["FY2025", "ebit", "300000000", "USD"],
      ["FY2025", "free_cash_flow", "180000000", "USD"], // (250 - 70) million
    ]);
    expect(out[0]!.sourceDetail).toBe("sec_edgar FY2025, retrieved 2026-12-18");
  });

  it("leaves out what is not reported and ignores half years", () => {
    const half = { ...statement("income", "2025-06-30", { revenue: "500" }), periodLength: "half_year" as const };
    const out = outcomesFromStatements([statement("income", "2024-12-31", { revenue: "1000" }), statement("cash_flow", "2024-12-31", { operating_cash_flow: "90" }), half]);
    expect(out.map((o) => o.metric)).toEqual(["revenue"]);
  });
});
