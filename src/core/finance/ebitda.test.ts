import { describe, expect, it } from "vitest";
import { plainDate } from "./dates";
import { toDecimal } from "./decimal";
import { ebitda, isImpairment } from "./ebitda";
import { computeRatios, mergeStatements, type StatementInput } from "./ratios";

const d = toDecimal;

// Made-up figures.
describe("ebitda", () => {
  it("adds back depreciation and write-downs (hand-worked)", () => {
    // A loss of 60 after a write-down of 100: -60 + 15 + 100 = 55.
    expect(ebitda({ operating_income: d(-60), depreciation_amortization: d(15), impairment: d(100) })?.toString()).toBe("55");
    expect(ebitda({ operating_income: d(40), depreciation_amortization: d(15) })?.toString()).toBe("55");
    expect(ebitda({ operating_income: d(40), impairment: d(5) })).toBeNull();
  });
});

describe("isImpairment", () => {
  it("reads printed labels", () => {
    for (const label of ["Impairment of assets", "Impairment expense", "Impairment of goodwill", "Impairment of exploration and evaluation expenditure"]) expect(isImpairment(label), label).toBe(true);
    for (const label of ["Restructuring and impairment expenses", "Depreciation, amortisation and impairment expense", "Impairment of trade receivables", "Impairment of investment in associates", "Reversal of impairment", "Profit before impairment", "Depreciation"]) expect(isImpairment(label), label).toBe(false);
  });
});

describe("statements with a write-down", () => {
  const base = { fiscalPeriod: "FY2026", periodEnd: plainDate("2026-06-30"), periodLength: "annual" as const, currency: "AUD" as const, unit: d(1000) };
  type Line = [label: string, code: string | null, value: number];
  const statement = (type: StatementInput["type"], lines: Line[]): StatementInput => ({ ...base, type, lineItems: lines.map(([label, code, value]) => ({ label, code, value: d(value) })) });
  const read = (income: Line[], cashFlow: Line[]) => {
    const [period] = mergeStatements([statement("income", [["EBIT", "operating_income", -60], ...income]), statement("cash_flow", [["D&A", "depreciation_amortization", 15], ...cashFlow])]);
    return computeRatios([period!]).find((r) => r.metric === "ebitda")!.value?.toString();
  };

  it("count it once, whichever statements print it and with either sign", () => {
    expect(read([], [["Impairment expense", null, 100]])).toBe("55000");
    expect(read([["Impairment of assets", null, -100]], [])).toBe("55000");
    expect(read([["Impairment of goodwill", null, -70], ["Impairment of software", null, -30]], [["Impairment expense", null, 100]])).toBe("55000");
    expect(read([], [])).toBe("-45000");
  });

  it("let a line with the code decide", () => {
    expect(read([["Write-downs", "impairment", 90]], [["Impairment expense", null, 100]])).toBe("45000");
  });
});
