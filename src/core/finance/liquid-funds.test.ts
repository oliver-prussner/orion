import { describe, expect, it } from "vitest";
import { plainDate } from "./dates";
import { toDecimal } from "./decimal";
import { isShortTermInvestment, liquidFunds } from "./liquid-funds";
import { computeRatios, mergeStatements, type StatementInput } from "./ratios";

const d = toDecimal;

// Made-up figures.
describe("liquidFunds", () => {
  it("adds short-term investments to cash, and needs a cash line", () => {
    expect(liquidFunds({ cash: d(10), short_term_investments: d(40) })?.toString()).toBe("50");
    expect(liquidFunds({ cash: d(10) })?.toString()).toBe("10");
    expect(liquidFunds({ short_term_investments: d(40) })).toBeNull();
  });
});

describe("isShortTermInvestment", () => {
  it("reads printed labels", () => {
    for (const label of ["Bank term deposits", "Term deposits", "Short-term investments", "Short term deposits", "Marketable securities"]) expect(isShortTermInvestment(label), label).toBe(true);
    for (const label of ["Cash and cash equivalents", "Cash and short-term deposits", "Term deposits (non-current)", "Restricted term deposits", "Other financial assets", "Security deposits", "Long-term investments", "Short-term borrowings"]) expect(isShortTermInvestment(label), label).toBe(false);
  });
});

describe("statements with term deposits", () => {
  const base = { fiscalPeriod: "FY2026", periodEnd: plainDate("2026-06-30"), periodLength: "annual" as const, currency: "AUD" as const, unit: d(1000) };
  const balance = (extra: { label: string; code: string | null; value: number }[]): StatementInput => ({
    ...base,
    type: "balance_sheet",
    lineItems: [
      ...[["cash", 100], ["current_assets", 300], ["current_liabilities", 80], ["current_debt", 20], ["long_term_debt", 50], ["shareholders_equity", 400]].map(([code, value]) => ({ label: String(code), code: String(code), value: d(value!) })),
      ...extra.map((l) => ({ ...l, value: d(l.value) })),
    ],
  });
  const value = (s: StatementInput, metric: string) => computeRatios(mergeStatements([s])).find((r) => r.metric === metric)!.value?.toString();

  it("count as cash in net debt and working capital, in the report's unit, from the printed label or the code", () => {
    // Net debt 70 - (100 + 60) = -90; working capital (300 - 160) - (80 - 20) = 80; both x 1,000.
    for (const code of [null, "short_term_investments"]) {
      const s = balance([{ label: "Bank term deposits", code, value: 60 }]);
      expect([value(s, "net_debt"), value(s, "net_working_capital")]).toEqual(["-90000", "80000"]);
    }
    // Without them: 70 - 100 = -30, and 200 - 60 = 140.
    expect([value(balance([]), "net_debt"), value(balance([]), "net_working_capital")]).toEqual(["-30000", "140000"]);
  });

  it("are left alone when the code is there, or when they cannot be current assets", () => {
    expect(value(balance([{ label: "Term deposits", code: null, value: 60 }, { label: "None reported", code: "short_term_investments", value: 0 }]), "net_debt")).toBe("-30000");
    expect(value(balance([{ label: "Term deposits", code: null, value: 250 }]), "net_debt")).toBe("-30000");
  });
});
