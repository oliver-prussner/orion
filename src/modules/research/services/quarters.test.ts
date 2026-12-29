import { describe, expect, it } from "vitest";
import { currency, plainDate, toDecimal, type StatementInput } from "@/core/finance";
import { quartersView } from "./quarters";

// Made-up company with a December year, in thousands of US dollars.
const income = (periodLength: "quarter" | "annual", end: string, revenue: string, operating?: string): StatementInput => ({
  type: "income",
  fiscalPeriod: end,
  periodEnd: plainDate(end),
  periodLength,
  currency: currency("USD"),
  unit: toDecimal(1000),
  lineItems: [{ code: "revenue", value: toDecimal(revenue) }, ...(operating ? [{ code: "operating_income", value: toDecimal(operating) }] : [])],
});
const statements = [
  income("quarter", "2025-03-31", "1000000", "100000"),
  income("quarter", "2025-06-30", "1000000", "100000"),
  income("quarter", "2025-09-30", "1000000", "100000"),
  income("annual", "2025-12-31", "4200000", "450000"),
  income("quarter", "2026-03-31", "1250000", "87500"),
];

describe("quartersView", () => {
  it("lists quarters newest first against the same quarter a year earlier", () => {
    const view = quartersView(statements)!;
    // Growth 1,250 / 1,000 = +25%. Margin 87.5 / 1,250 = 7%, from 10%: 3 points thinner.
    expect(view.rows[0]).toMatchObject({ quarter: "Mar 2026", salesGrowth: "+25%", margin: "7%", marginChange: "−3 pts", sales: "1,250", derived: false });
    expect(view.answer).toBe("Mar 2026: Sales up 25% on a year earlier, margin thinner");
    // Fourth quarter: 4,200 - 3,000 = 1,200, with nothing a year earlier to compare.
    expect(view.rows[1]).toMatchObject({ quarter: "Dec 2025", salesGrowth: "–", marginChange: "–", sales: "1,200", derived: true });
    expect(view.rows).toHaveLength(5);
    expect(view.anyDerived).toBe(true);
  });

  it("shows nothing for a company with yearly accounts only", () => {
    expect(quartersView([income("annual", "2025-12-31", "4200000")])).toBeNull();
    expect(quartersView([])).toBeNull();
  });
});
