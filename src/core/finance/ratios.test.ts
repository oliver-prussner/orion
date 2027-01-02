import { describe, expect, it } from "vitest";
import { plainDate } from "./dates";
import { toDecimal } from "./decimal";
import { cagr, computeRatios, mergeStatements, RATIO_DEFINITIONS, RatioInputError, type StatementInput } from "./ratios";

// Golden tests: made-up company, figures in millions (unit 1,000,000), every
// expected value worked by hand in the comments.

const statement = (type: StatementInput["type"], fy: string, end: string, lines: Record<string, string>): StatementInput => ({
  type,
  fiscalPeriod: fy,
  periodEnd: plainDate(end),
  periodLength: "annual",
  currency: "AUD",
  unit: toDecimal(1_000_000),
  lineItems: Object.entries(lines).map(([code, value]) => ({ code, value: toDecimal(value) })),
});

const fy = (label: string, end: string, income: Record<string, string>, balance: Record<string, string>, cash: Record<string, string>) => [
  statement("income", label, end, income),
  statement("balance_sheet", label, end, balance),
  statement("cash_flow", label, end, cash),
];

const statements = [
  ...fy(
    "FY2025",
    "2025-06-30",
    { revenue: "100", cost_of_revenue: "60", operating_income: "20", interest_expense: "2", pretax_income: "18", income_tax: "4.5", net_income: "13.5", diluted_shares: "50" },
    { cash: "10", current_assets: "40", current_liabilities: "25", current_debt: "5", long_term_debt: "45", shareholders_equity: "100" },
    { operating_cash_flow: "25", depreciation_amortization: "5", capital_expenditure: "8", dividends_paid: "6" },
  ),
  ...fy(
    "FY2026",
    "2026-06-30",
    { revenue: "120", cost_of_revenue: "70", operating_income: "30", interest_expense: "3", pretax_income: "27", income_tax: "6.75", net_income: "20.25", diluted_shares: "50" },
    { cash: "20", current_assets: "50", current_liabilities: "30", current_debt: "5", long_term_debt: "55", shareholders_equity: "110" },
    { operating_cash_flow: "33", depreciation_amortization: "6", capital_expenditure: "9", dividends_paid: "8" },
  ),
];

const periods = mergeStatements(statements);
const ratios = computeRatios(periods);
const get = (metric: string, end: string) => ratios.find((r) => r.metric === metric && r.fiscalPeriodEnd === end)!;
const v = (metric: string, dp = 10) => get(metric, "2026-06-30").value!.toFixed(dp);

describe("mergeStatements", () => {
  it("joins the three statements per period, scales money and share counts by the unit", () => {
    expect(periods.map((p) => p.fiscalPeriod)).toEqual(["FY2025", "FY2026"]);
    expect(periods[1]!.lines.revenue!.toFixed()).toBe("120000000");
    expect(periods[1]!.lines.diluted_shares!.toFixed()).toBe("50000000");
  });

  it("refuses a period reported in two currencies", () => {
    const usd = { ...statement("cash_flow", "FY2026", "2026-06-30", {}), currency: "USD" as const };
    expect(() => mergeStatements([statements[3]!, usd])).toThrow(RatioInputError);
  });
});

describe("computeRatios (hand-worked, FY2026)", () => {
  it("computes margins and growth", () => {
    expect(v("revenue_growth")).toBe("0.2000000000"); // 120 / 100 - 1
    expect(v("gross_margin")).toBe("0.4166666667"); // 50 / 120
    expect(v("operating_margin")).toBe("0.2500000000"); // 30 / 120
    expect(v("net_margin")).toBe("0.1687500000"); // 20.25 / 120
    expect(v("effective_tax_rate")).toBe("0.2500000000"); // 6.75 / 27
  });

  it("computes cash flow measures in whole currency units", () => {
    expect(v("ebitda", 0)).toBe("36000000"); // 30 + 6
    expect(v("free_cash_flow", 0)).toBe("24000000"); // 33 - 9
    expect(get("free_cash_flow", "2026-06-30")).toMatchObject({ measure: "money", currency: "AUD", fiscalPeriod: "FY2026", periodLength: "annual" });
    expect(v("fcf_margin")).toBe("0.2000000000"); // 24 / 120
    expect(v("fcf_conversion")).toBe("1.1851851852"); // 24 / 20.25
    expect(v("capex_to_revenue")).toBe("0.0750000000"); // 9 / 120
    expect(v("depreciation_to_revenue")).toBe("0.0500000000"); // 6 / 120
    expect(v("net_working_capital", 0)).toBe("5000000"); // (50 - 20) - (30 - 5)
    expect(v("nwc_to_revenue")).toBe("0.0416666667"); // 5 / 120
    expect(v("payout_ratio")).toBe("0.3950617284"); // 8 / 20.25
  });

  it("computes returns on average capital", () => {
    expect(v("return_on_equity")).toBe("0.1928571429"); // 20.25 / ((100 + 110) / 2)
    // NOPAT 30 x 0.75 = 22.5; invested capital 100 + 50 - 10 = 140 and 110 + 60 - 20 = 150, average 145
    expect(v("roic")).toBe("0.1551724138");
  });

  it("counts a loss year in return on invested capital, with the tax charged and no tax benefit (D-104)", () => {
    const roic = (ebit: string, pretax: string, tax: string) => {
      // Invested capital 100 + 30 - 10 = 120 and 80 + 30 - 30 = 80, average 100.
      const rows = computeRatios(mergeStatements([
        statement("balance_sheet", "FY2025", "2025-06-30", { shareholders_equity: "100", long_term_debt: "30", cash: "10" }),
        statement("income", "FY2026", "2026-06-30", { operating_income: ebit, pretax_income: pretax, income_tax: tax }),
        statement("balance_sheet", "FY2026", "2026-06-30", { shareholders_equity: "80", long_term_debt: "30", cash: "30" }),
      ]));
      return rows.find((r) => r.metric === "roic" && r.fiscalPeriod === "FY2026")!.value?.toFixed(2);
    };
    expect(roic("-20", "-25", "-7")).toBe("-0.20"); // the 7 of tax benefit is not counted
    expect(roic("-20", "-25", "3")).toBe("-0.23"); // -20 - 3
    expect(roic("5", "-2", "1")).toBe("0.04"); // 5 - 1
    expect(roic("20", "0", "0")).toBe("0.20");
  });

  it("counts finance leases with borrowings (D-153)", () => {
    const rows = computeRatios(mergeStatements([
      statement("balance_sheet", "FY2026", "2026-06-30", { shareholders_equity: "100", current_debt: "5", long_term_debt: "15", finance_leases: "60", cash: "10" }),
    ]));
    const of = (metric: string) => rows.find((r) => r.metric === metric)!.value?.toFixed(2);
    expect(of("net_debt")).toBe("70000000.00"); // 5 + 15 + 60 - 10
    expect(of("debt_to_equity")).toBe("0.80"); // 80 / 100
  });

  it("computes leverage and liquidity", () => {
    expect(v("net_debt", 0)).toBe("40000000"); // 5 + 55 - 20
    expect(v("net_debt_to_ebitda")).toBe("1.1111111111"); // 40 / 36
    expect(v("debt_to_equity")).toBe("0.5454545455"); // 60 / 110
    expect(v("interest_cover")).toBe("10.0000000000"); // 30 / 3
    expect(v("current_ratio")).toBe("1.6666666667"); // 50 / 30
  });

  it("returns null with a reason instead of guessing", () => {
    expect(get("revenue_growth", "2025-06-30")).toMatchObject({ value: null, reason: "No prior-year annual report before FY2025." });
    expect(get("roic", "2025-06-30").value).toBeNull();
    const noTax = computeRatios(mergeStatements([statement("income", "FY2026", "2026-06-30", { revenue: "10", pretax_income: "-1", income_tax: "0" })]));
    expect(noTax.find((r) => r.metric === "effective_tax_rate")!.reason).toMatch(/not positive/);
    // A credit on a profit (-5 on 10) and tax above the profit (12 on 10) say nothing about the usual rate.
    const odd = (tax: string) => computeRatios(mergeStatements([statement("income", "FY2026", "2026-06-30", { pretax_income: "10", income_tax: tax })])).find((r) => r.metric === "effective_tax_rate")!;
    expect(odd("-5")).toMatchObject({ value: null, reason: expect.stringMatching(/credit in FY2026/) });
    expect(odd("12")).toMatchObject({ value: null, reason: expect.stringMatching(/more than the whole profit/) });
    expect(String(odd("0").value)).toBe("0");
    expect(noTax.find((r) => r.metric === "free_cash_flow")!.reason).toBe("Operating cash flow not reported for FY2026.");
  });

  it("gives every period every defined metric", () => {
    expect(ratios).toHaveLength(2 * RATIO_DEFINITIONS.length);
  });
});

describe("cagr", () => {
  it("compounds over years (hand-worked)", () => {
    expect(cagr(toDecimal(100), toDecimal(121), toDecimal(2)).toFixed(10)).toBe("0.1000000000");
    expect(() => cagr(toDecimal(0), toDecimal(1), toDecimal(1))).toThrow(RatioInputError);
  });
});

describe("operating income worked out where the report prints none (D-065)", () => {
  // Made-up: profit before tax 50 + interest expense 4 - interest income 6 - gain on an investment 18 = 30.
  const income = { revenue: "120", pretax_income: "50", interest_expense: "4", interest_income: "6", investment_gains: "18", income_tax: "12.5" };
  const merge = (lines: Record<string, string>) => mergeStatements([statement("income", "FY2026", "2026-06-30", lines)])[0]!;

  it("adds back interest and takes out gains outside operations", () => {
    const p = merge(income);
    expect(p.lines.operating_income!.toFixed()).toBe("30000000");
    expect(p.operatingIncomeWorkedOut).toBe(true);
    // 30 / 120
    expect(computeRatios([p]).find((r) => r.metric === "operating_margin")!.value!.toFixed()).toBe("0.25");
  });

  it("adds a loss outside operations back", () => {
    // 50 + 4 - 6 + 10 = 58
    expect(merge({ ...income, investment_gains: "-10" }).lines.operating_income!.toFixed()).toBe("58000000");
  });

  it("leaves it missing unless every line is there, so an unread note never passes for zero", () => {
    for (const code of ["pretax_income", "interest_expense", "interest_income", "investment_gains"]) {
      const lines: Record<string, string> = { ...income };
      delete lines[code];
      expect(merge(lines).lines.operating_income).toBeUndefined();
    }
    expect(merge({ ...income, investment_gains: "0" }).lines.operating_income!.toFixed()).toBe("48000000");
  });

  it("never replaces a reported operating income", () => {
    const p = merge({ ...income, operating_income: "31" });
    expect(p.lines.operating_income!.toFixed()).toBe("31000000");
    expect(p.operatingIncomeWorkedOut).toBeUndefined();
  });
});

describe("businesses sold, read from the printed line (D-212)", () => {
  const sold = (amount: string, extra: Record<string, string> = {}) => {
    const income = statement("income", "FY2026", "2026-06-30", { pretax_income: "100", income_tax: "30", net_income: "110", ...extra });
    return mergeStatements([{ ...income, lineItems: [...income.lineItems, { code: null, label: "Profit from discontinued operations", value: toDecimal(amount) }] }])[0]!.lines.discontinued_operations?.toFixed();
  };

  it("counts the line when it explains the gap to net income, also beside other owners' share", () => {
    // 100 - 30 = 70; 110 - 70 = 40.
    expect(sold("40")).toBe("40000000");
    expect(sold("45")).toBe("45000000");
  });

  it("leaves out an amount that explains nothing, and a line that carries the code decides", () => {
    expect(sold("-40")).toBeUndefined();
    expect(sold("90")).toBeUndefined();
    expect(sold("40", { discontinued_operations: "38" })).toBe("38000000");
  });
});
