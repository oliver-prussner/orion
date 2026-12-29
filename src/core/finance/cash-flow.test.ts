import { describe, expect, it } from "vitest";
import { capitalSpending, freeCashFlow, isOtherCapitalSpending } from "./cash-flow";
import { plainDate } from "./dates";
import { toDecimal as d } from "./decimal";
import { computeRatios, mergeStatements } from "./ratios";

describe("freeCashFlow", () => {
  it("subtracts capital spending stored as positive payments (hand-worked)", () => {
    expect(freeCashFlow({ operating_cash_flow: d("1200"), capital_expenditure: d("300") })!.toFixed()).toBe("900");
    expect(freeCashFlow({ operating_cash_flow: d("-50"), capital_expenditure: d("0") })!.toFixed()).toBe("-50");
    expect(freeCashFlow({ operating_cash_flow: d("1200"), capital_expenditure: d("300"), other_capital_expenditure: d("450") })!.toFixed()).toBe("450");
    expect(capitalSpending({ capital_expenditure: d("300"), other_capital_expenditure: d("450") })!.toFixed()).toBe("750");
  });

  it("is unknown when a line is missing, and never guesses the sign of a negative payment", () => {
    expect(freeCashFlow({ operating_cash_flow: d("1200") })).toBeNull();
    expect(freeCashFlow({ operating_cash_flow: d("1200"), other_capital_expenditure: d("10") })).toBeNull();
    expect(freeCashFlow({ operating_cash_flow: d("1200"), capital_expenditure: d("-300") })).toBeNull();
    expect(freeCashFlow({ operating_cash_flow: d("1200"), capital_expenditure: d("300"), other_capital_expenditure: d("-1") })).toBeNull();
  });
});

describe("isOtherCapitalSpending", () => {
  it.each(["Payments for intangible assets", "Payments for intangibles", "Payments for capitalised development costs", "Payment for software", "Payments for mine properties", "Payments for capitalised exploration & evaluation expenditure", "Purchase of intangible assets"])("counts %s", (label) => {
    expect(isOtherCapitalSpending(label)).toBe(true);
  });

  it.each(["Payments for property, plant and equipment", "Payments for exploration and evaluation", "Payments to suppliers and employees", "Payments for businesses, net of cash, including intangible assets", "Proceeds from sale of intangible assets", "Amortisation of intangible assets", "Payment of capitalised borrowing costs"])("leaves out %s", (label) => {
    expect(isOtherCapitalSpending(label)).toBe(false);
  });
});

describe("payments stored only as printed", () => {
  const cashFlow = (extra: { code: string | null; label: string; value: ReturnType<typeof d> }[]) => ({
    type: "cash_flow" as const,
    fiscalPeriod: "FY2026",
    periodEnd: plainDate("2026-06-30"),
    periodLength: "annual" as const,
    currency: "AUD" as const,
    unit: d("1000"),
    lineItems: [{ code: "operating_cash_flow", label: "Net cash from operating activities", value: d("900") }, { code: "capital_expenditure", label: "Payments for plant", value: d("100") }, ...extra],
  });
  const fcf = (extra: Parameters<typeof cashFlow>[0]) => computeRatios(mergeStatements([cashFlow(extra)])).find((r) => r.metric === "free_cash_flow")!.value!.toFixed();

  it("are added up and taken from free cash flow, whichever sign they were printed with", () => {
    // 900 - 100 - 250 - 50 = 500 thousand.
    expect(fcf([{ code: null, label: "Payments for mine properties", value: d("-250") }, { code: null, label: "Payments for software", value: d("50") }])).toBe("500000");
  });

  it("are not counted again when a line carries the code", () => {
    expect(fcf([{ code: null, label: "Payments for intangible assets", value: d("-250") }, { code: "other_capital_expenditure", label: "Total added up by Orion", value: d("300") }])).toBe("500000");
  });
});
