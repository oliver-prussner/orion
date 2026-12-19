import { describe, expect, it } from "vitest";
import { currency, plainDate, QUALITY_EXPLORER_V1, QUALITY_STANDARD_V1, toDecimal, type StatementInput } from "@/core/finance";
import { buildQualityScore, describeTemplate, QualityScoreError } from "./quality-score";

const d = toDecimal;
const today = plainDate("2026-12-19");
/** Made-up company: four June years, every line a round number. */
const year = (y: number, revenue: string, netIncome: string): (StatementInput & { retrievedAt: Date })[] => {
  const base = { fiscalPeriod: `FY${y}`, periodEnd: plainDate(`${y}-06-30`), periodLength: "annual" as const, currency: currency("AUD"), unit: d(1), retrievedAt: new Date(`${y}-09-01T00:00:00Z`) };
  return [
    { ...base, type: "income", lineItems: [["revenue", revenue], ["operating_income", d(netIncome).times(2).toString()], ["pretax_income", d(netIncome).times("1.3").toString()], ["income_tax", d(netIncome).times("0.3").toString()], ["interest_expense", "4"], ["net_income", netIncome], ["diluted_shares", "100"], ["depreciation_amortization", "10"]].map(([code, v]) => ({ code: code!, value: d(v!) })) },
    { ...base, type: "balance_sheet", lineItems: [["cash", "50"], ["current_assets", "120"], ["current_liabilities", "60"], ["current_debt", "0"], ["long_term_debt", "30"], ["total_assets", "400"], ["shareholders_equity", "250"]].map(([code, v]) => ({ code: code!, value: d(v!) })) },
    { ...base, type: "cash_flow", lineItems: [["operating_cash_flow", d(netIncome).times("1.2").toString()], ["capital_expenditure", d(netIncome).times("0.2").toString()]].map(([code, v]) => ({ code: code!, value: d(v!) })) },
  ];
};
const statements = [...year(2023, "100", "10"), ...year(2024, "110", "11"), ...year(2025, "121", "12.1"), ...year(2026, "133.1", "13.31")];

describe("buildQualityScore", () => {
  it("computes statement metrics with the date they were first stored, and adds judgements and typed figures", () => {
    const { result, inputs, gaps } = buildQualityScore({
      template: QUALITY_STANDARD_V1,
      statements,
      judgements: { moat_rubric: { score: 7.5, reason: "Switching costs" } },
      metrics: { customer_concentration: { value: "0.1", source: "Annual report FY2026, p. 12", category: 2 } },
      today,
    });
    expect(inputs.revenue_cagr_5y?.evidence).toMatchObject({ asOf: "2026-09-01", category: 2, source: "Stored annual statements" });
    expect(inputs.moat_rubric).toMatchObject({ kind: "rubric", score: 7.5, reason: "Switching costs", evidence: { category: 7 } });
    expect(inputs.customer_concentration).toMatchObject({ kind: "metric", evidence: { category: 2, source: "Annual report FY2026, p. 12" } });
    expect(gaps.eps_cagr_5y).toBeUndefined();
    expect(result.templateId).toBe(QUALITY_STANDARD_V1.id);
    expect(result.missing).not.toContain("roic_5y");
  });

  it("does not read statements for the explorer template", () => {
    const { inputs } = buildQualityScore({ template: QUALITY_EXPLORER_V1, statements, judgements: {}, metrics: {}, today });
    expect(Object.keys(inputs)).toEqual([]);
  });

  it("refuses unknown keys, bad levels, missing reasons and figures that override statements", () => {
    const base = { template: QUALITY_STANDARD_V1, statements, judgements: {}, metrics: {}, today };
    expect(() => buildQualityScore({ ...base, judgements: { nope: { score: 5, reason: "x" } } })).toThrow(QualityScoreError);
    expect(() => buildQualityScore({ ...base, judgements: { moat_rubric: { score: 6, reason: "x" } } })).toThrow(/five levels/);
    expect(() => buildQualityScore({ ...base, judgements: { moat_rubric: { score: 5, reason: " " } } })).toThrow(/reason/);
    expect(() => buildQualityScore({ ...base, metrics: { revenue_cagr_5y: { value: "0.1", source: "x", category: 2 } } })).toThrow(/stored statements/);
    expect(() => buildQualityScore({ ...base, metrics: { customer_concentration: { value: "ten", source: "x", category: 2 } } })).toThrow(/number/);
  });

  it("describes templates for the form, marking statement metrics only on the standard template", () => {
    expect(describeTemplate(QUALITY_STANDARD_V1).fields.find((f) => f.key === "roic_5y")?.automatic).toBe("from stored statements");
    expect(describeTemplate(QUALITY_EXPLORER_V1).fields.every((f) => f.automatic === null)).toBe(true);
  });
});
