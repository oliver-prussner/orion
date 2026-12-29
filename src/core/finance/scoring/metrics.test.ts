import { describe, expect, it } from "vitest";
import { plainDate, type PlainDate } from "../dates";
import { toDecimal } from "../decimal";
import type { ReportedPeriod } from "../ratios";
import { computeScore, DEBT_WITHOUT_EARNINGS, NO_INTEREST_COVER, QUALITY_PRODUCER_V1, QUALITY_REIT_V1, qualityMetricInputs, QUALITY_STANDARD_V1, scoreFromAnchors } from "./index";

const d = toDecimal;
/** Five June years, revenue 100 growing 10% a year, simple round numbers worked by hand. */
const period = (year: number, revenue: string, netIncome: string, shares: string): ReportedPeriod => ({
  fiscalPeriod: `FY${year}`,
  periodEnd: plainDate(`${year}-06-30`),
  periodLength: "annual",
  currency: "AUD",
  lines: {
    revenue: d(revenue),
    operating_income: d(netIncome).times(2),
    income_tax: d(netIncome).times("0.3"),
    pretax_income: d(netIncome).times("1.3"),
    interest_expense: d("4"),
    net_income: d(netIncome),
    diluted_shares: d(shares),
    cash: d("50"),
    current_assets: d("120"),
    current_liabilities: d("60"),
    current_debt: d("0"),
    long_term_debt: d("30"),
    total_assets: d("400"),
    shareholders_equity: d("250"),
    operating_cash_flow: d(netIncome).times("1.2"),
    capital_expenditure: d(netIncome).times("0.2"),
    depreciation_amortization: d("10"),
  },
});
const periods = [period(2021, "100", "10", "100"), period(2022, "110", "11", "100"), period(2023, "121", "12.1", "100"), period(2024, "133.1", "13.31", "100"), period(2025, "146.41", "14.641", "100"), period(2026, "161.051", "16.1051", "100")];
const source = { knownAt: (end: PlainDate) => plainDate(`${end.slice(0, 4)}-08-31`), category: 2, source: "Annual reports" };
const v = (x: { kind: string; value?: { toFixed(n: number): string } } | undefined) => (x && x.kind === "metric" ? x.value!.toFixed(4) : undefined);

describe("qualityMetricInputs", () => {
  it("scores the return of a business that needs almost no capital (D-146, hand-worked)", () => {
    // Equity 20, no debt, cash 50: capital is -30, so a tenth of the 100 of sales, 10, counts instead.
    const light = (year: number, profit: string, tax: string): ReportedPeriod => {
      const p = period(year, "100", "10", "100");
      return { ...p, lines: { ...p.lines, operating_income: d(profit), pretax_income: d(profit), income_tax: d(tax), shareholders_equity: d("20"), long_term_debt: d("0") } };
    };
    // After tax 3, 3, 6 and -4 on 10: 30%, 30%, 60% counted as 50%, and -40%. Mean 0.7 / 4 = 0.175.
    const { inputs } = qualityMetricInputs([light(2022, "4", "1"), light(2023, "4", "1"), light(2024, "4", "1"), light(2025, "8", "2"), light(2026, "-4", "0")], source);
    expect(v(inputs.roic_5y)).toBe("0.1750");
    // Squared distances 0.015625 + 0.015625 + 0.105625 + 0.330625 = 0.4675; / 3 = 0.155833; root 0.3948.
    expect(v(inputs.roic_stability)).toBe("0.3948");
    expect(inputs.roic_5y?.evidence.source).toMatch(/at least a tenth of sales/);
    // Capital 250 + 30 - 50 = 230 is well above a tenth of sales: nothing is changed.
    expect(qualityMetricInputs(periods, source).inputs.roic_5y?.evidence.source).toBe("Annual reports");
  });

  it("derives growth, balance-sheet and cash metrics from annual statements (hand-worked)", () => {
    const { inputs, gaps } = qualityMetricInputs(periods, source);
    // Revenue and EPS grow exactly 10% a year over the last 5 years; shares flat.
    expect(v(inputs.revenue_cagr_5y)).toBe("0.1000");
    expect(v(inputs.eps_cagr_5y)).toBe("0.1000");
    expect(v(inputs.fcf_ps_cagr_5y)).toBe("0.1000");
    expect(v(inputs.share_growth_3y)).toBe("0.0000");
    // FCF = 1.2 NI - 0.2 NI = NI: conversion 1.
    expect(v(inputs.cash_conversion)).toBe("1.0000");
    // Current ratio 120 / 60 = 2.
    expect(v(inputs.current_ratio)).toBe("2.0000");
    // Net debt 30 - 50 = -20 (net cash) over EBITDA 2 x 16.1051 + 10 = 42.2102 -> -0.4738.
    expect(v(inputs.net_debt_to_ebitda)).toBe("-0.4738");
    expect(inputs.revenue_cagr_5y!.evidence.asOf).toBe("2026-08-31");
    expect(inputs.revenue_cagr_5y!.evidence.period).toBe("FY2021 to FY2026");
    expect(gaps).not.toHaveProperty("revenue_cagr_5y");
  });

  it("measures growth and cash against what the business earned, not a gain on an investment (D-097)", () => {
    // FY2026 also books a 100 gain at 30% tax: net income and profit before tax rise, cash does not. One tax rate for the year:
    // profit before tax 16.1051 / 0.7 + 100, tax 30% of it, net income 16.1051 + 70.
    const pretax = d("16.1051").dividedBy("0.7").plus(100);
    const last = periods.at(-1)!;
    const gained = [...periods.slice(0, -1), { ...last, lines: { ...last.lines, pretax_income: pretax, income_tax: pretax.times("0.3"), net_income: d("86.1051"), investment_gains: d("100") } }];
    const { inputs } = qualityMetricInputs(gained, source);
    expect(v(inputs.eps_cagr_5y)).toBe("0.1000");
    expect(v(inputs.cash_conversion)).toBe("1.0000");
  });

  it("leaves metrics out with a reason when history is too short", () => {
    const { inputs, gaps } = qualityMetricInputs(periods.slice(-2), source);
    expect(inputs.revenue_cagr_5y).toBeUndefined();
    expect(gaps.revenue_cagr_5y).toMatch(/at least 3 years/);
    expect(gaps.roic_5y).toMatch(/at least 3 annual periods/);
    expect(inputs.share_growth_3y).toBeDefined();
  });

  it("feeds the engine directly; a past score date refuses figures not yet known", () => {
    const { inputs } = qualityMetricInputs(periods, source);
    const r = computeScore(QUALITY_STANDARD_V1, inputs, plainDate("2026-12-19"));
    expect(r.missing).toContain("moat_rubric");
    expect(() => computeScore(QUALITY_STANDARD_V1, inputs, plainDate("2026-07-01"))).toThrow(/look-ahead/);
  });

  it("leaves money growth out when the first and last years are in different currencies, but keeps share count growth", () => {
    const switched = periods.map((p, i) => (i === periods.length - 1 ? { ...p, currency: "USD" as const } : p));
    const { inputs, gaps } = qualityMetricInputs(switched, source);
    expect(inputs.revenue_cagr_5y).toBeUndefined();
    expect(gaps.revenue_cagr_5y).toBe("Revenue growth is left out: FY2021 is reported in AUD and FY2026 in USD, so the change would include the exchange rate.");
    expect(gaps.eps_cagr_5y).toContain("is left out");
    expect(v(inputs.share_growth_3y)).toBe("0.0000");
  });

  it("scores a fall into loss and debt without earnings at the bottom, not as unknown (D-105)", () => {
    const with_ = (i: number, lines: Record<string, ReturnType<typeof d>>) => periods.map((p, n) => (n === (i + periods.length) % periods.length ? { ...p, lines: { ...p.lines, ...lines } } : p));
    const loss = { net_income: d("-5"), operating_income: d("-12"), pretax_income: d("-6"), income_tax: d("-1"), operating_cash_flow: d("-3") };
    // EBITDA -12 + 10 = -2; net debt 80 - 50 = 30.
    const fell = qualityMetricInputs(with_(-1, { ...loss, long_term_debt: d("80") }), source).inputs;
    for (const key of ["eps_cagr_5y", "fcf_ps_cagr_5y"] as const) {
      expect(v(fell[key])).toBe("-1.0000");
      expect(fell[key]!.evidence.source).toBe("Annual reports: positive in FY2021 and not in FY2026, scored at the bottom");
    }
    expect(v(fell.net_debt_to_ebitda)).toBe("12.0000");
    for (const t of [QUALITY_STANDARD_V1, QUALITY_PRODUCER_V1]) {
      for (const f of t.pillars.flatMap((p) => p.subFactors)) {
        if (f.kind === "metric" && f.key === "net_debt_to_ebitda") expect(scoreFromAnchors(d(DEBT_WITHOUT_EARNINGS), f.anchors).toString()).toBe("0");
      }
    }
    // Net cash (30 - 50) with a loss, and a loss in the first year, still say nothing.
    expect(qualityMetricInputs(with_(-1, loss), source).gaps.net_debt_to_ebitda).toBe("EBITDA is not positive in FY2026.");
    expect(qualityMetricInputs(with_(0, loss), source).gaps.eps_cagr_5y).toMatch(/first year is zero or negative/);
  });

  it("counts interest cover as nothing to cover only when the accounts state no borrowings (D-075)", () => {
    const last = (lines: Record<string, ReturnType<typeof d> | undefined>) => {
      const p = periods.at(-1)!;
      const merged = Object.fromEntries(Object.entries({ ...p.lines, ...lines }).filter(([, x]) => x !== undefined));
      return qualityMetricInputs([...periods.slice(0, -1), { ...p, lines: merged }], source);
    };
    const none = { current_debt: d("0"), long_term_debt: d("0") };
    // No borrowings, interest of zero or not reported, operating profit 2 x 16.1051: the top anchor.
    for (const interest_expense of [d("0"), undefined]) {
      const { inputs, gaps } = last({ ...none, interest_expense });
      expect(v(inputs.interest_cover)).toBe("12.0000");
      expect(inputs.interest_cover!.evidence.source).toBe("Annual reports: no borrowings and no interest to pay, scored at the top anchor");
      expect(gaps.interest_cover).toBeUndefined();
    }
    // Borrowings not stated, some borrowings, or an operating loss: still missing, never guessed.
    for (const lines of [{ current_debt: undefined, long_term_debt: undefined }, { current_debt: d("0"), long_term_debt: undefined }, { current_debt: d("0"), long_term_debt: d("30") }, { ...none, operating_income: d("-5") }]) {
      const { inputs, gaps } = last({ interest_expense: d("0"), ...lines });
      expect(inputs.interest_cover).toBeUndefined();
      expect(gaps.interest_cover).toBeTruthy();
    }
    // The figure is the top score in every template that uses it.
    for (const t of [QUALITY_STANDARD_V1, QUALITY_PRODUCER_V1, QUALITY_REIT_V1]) {
      const f = t.pillars.flatMap((p) => p.subFactors).find((x) => x.key === "interest_cover");
      expect(f?.kind === "metric" && scoreFromAnchors(NO_INTEREST_COVER, f.anchors).toNumber(), t.id).toBe(10);
    }
  });

  it("returns nothing for a company without annual statements", () => {
    expect(qualityMetricInputs([], source).gaps).toEqual({ all: "No annual statements stored." });
  });

  it("starts per-share growth after a split, and does not score it as new shares (D-130)", () => {
    // Ten for one in FY2023: 100 -> 1000 shares while equity stays at 250.
    const split = periods.map((p, i) => (i >= 2 ? { ...p, lines: { ...p.lines, diluted_shares: d("1000") } } : p));
    const { inputs } = qualityMetricInputs(split, source);
    expect(inputs.share_growth_3y).toMatchObject({ value: d("0") });
    // FY2023 to FY2026: profit and shares give 10% a year, as before the split.
    const eps = inputs.eps_cagr_5y;
    expect(eps?.kind === "metric" && eps.value.toFixed(4)).toBe("0.1000");
    expect(eps?.evidence.period).toBe("FY2023 to FY2026");
    // Split in the newest year: nothing to compare with yet, and it says why.
    const latest = periods.map((p, i) => (i === 5 ? { ...p, lines: { ...p.lines, diluted_shares: d("1000") } } : p));
    const { gaps } = qualityMetricInputs(latest, source);
    expect(gaps.share_growth_3y).toMatch(/10 times its old level in FY2026 .* looks like a split/);
    expect(gaps.eps_cagr_5y).toMatch(/looks like a split/);
  });
});
