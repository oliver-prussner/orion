import { describe, expect, it } from "vitest";
import { currency, plainDate, QUALITY_BANK_V1, QUALITY_BIOTECH_V1, QUALITY_EXPLORER_V1, QUALITY_PRODUCER_V1, QUALITY_REIT_V1, QUALITY_STANDARD_V1, toDecimal, type StatementInput } from "@/core/finance";
import { buildQualityScore, describeTemplate, latestAnnualRevenue, QUALITY_TEMPLATES, QualityScoreError, suggestQualityTemplate } from "@/core/research/quality-score";

const d = toDecimal;
const today = plainDate("2026-12-19");
/** Made-up company: four June years, every line a round number. */
const year = (y: number, revenue: string, netIncome: string): (StatementInput & { provider: string; retrievedAt: Date })[] => {
  const base = { fiscalPeriod: `FY${y}`, periodEnd: plainDate(`${y}-06-30`), periodLength: "annual" as const, currency: currency("AUD"), unit: d(1), provider: "sec-edgar", retrievedAt: new Date(`${y}-09-01T00:00:00Z`) };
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

  it("uses a figure given for a company whose accounts leave out debt, and drops it once they have one (D-075)", () => {
    const given = { interest_cover: { value: "12", source: "Annual report FY2026, note 14: no borrowings", category: 2 } };
    const silent = statements.map((s) => ({ ...s, lineItems: s.lineItems.filter((l) => !["interest_expense", "current_debt", "long_term_debt"].includes(l.code ?? "")) }));
    const base = { template: QUALITY_STANDARD_V1, judgements: {}, metrics: given, today };
    expect(buildQualityScore({ ...base, statements: silent, metrics: {} }).inputs.interest_cover).toBeUndefined();
    expect(buildQualityScore({ ...base, statements: silent }).inputs.interest_cover?.evidence.source).toBe("Annual report FY2026, note 14: no borrowings");
    // Stored: operating income 2 x 13.31 over interest of 4 = 6.655.
    const stored = buildQualityScore({ ...base, statements }).inputs.interest_cover;
    expect(stored?.kind === "metric" && stored.value.toString()).toBe("6.655");
  });

  it("describes templates for the form, marking statement metrics only on the standard template", () => {
    expect(describeTemplate(QUALITY_STANDARD_V1).fields.find((f) => f.key === "roic_5y")?.automatic).toBe("from stored statements");
    expect(describeTemplate(QUALITY_EXPLORER_V1).fields.every((f) => f.automatic === null)).toBe(true);
  });

  it("fills statement metrics in any template that scores them, and only those", () => {
    const producer = buildQualityScore({ template: QUALITY_PRODUCER_V1, statements, judgements: {}, metrics: {}, today });
    // The producer template scores net debt, interest cover, cash conversion, share growth and ROIC, not revenue growth.
    const producerKeys = ["cash_conversion", "interest_cover", "net_debt_to_ebitda", "roic_5y", "share_growth_3y"];
    expect(Object.keys(producer.inputs).length).toBeGreaterThan(0);
    expect(Object.keys(producer.inputs).every((k) => producerKeys.includes(k))).toBe(true);
    expect(producer.inputs.revenue_cagr_5y).toBeUndefined();
    expect(producer.inputs.interest_cover).toBeDefined();
    expect(Object.keys(producer.gaps).every((k) => k === "all" || ["cash_conversion", "interest_cover", "net_debt_to_ebitda", "roic_5y", "share_growth_3y"].includes(k))).toBe(true);
    // The REIT template scores interest cover with its own anchors; the bank and biotech templates take nothing from statements.
    expect(buildQualityScore({ template: QUALITY_REIT_V1, statements, judgements: {}, metrics: {}, today }).inputs.interest_cover).toBeDefined();
    expect(Object.keys(buildQualityScore({ template: QUALITY_BANK_V1, statements, judgements: {}, metrics: {}, today }).inputs)).toEqual([]);
    expect(Object.keys(buildQualityScore({ template: QUALITY_BIOTECH_V1, statements, judgements: {}, metrics: {}, today }).inputs)).toEqual([]);
    expect(describeTemplate(QUALITY_PRODUCER_V1).fields.find((f) => f.key === "roic_5y")?.automatic).toBe("from stored statements");
  });

  it("offers six quality templates, each scoring 50 when every factor sits at its middle level", () => {
    expect(QUALITY_TEMPLATES.map((t) => t.id)).toEqual(["quality-standard", "quality-explorer", "quality-producer", "quality-biotech", "quality-bank", "quality-reit"]);
    for (const template of QUALITY_TEMPLATES) {
      const fields = template.pillars.flatMap((p) => p.subFactors);
      const judgements = Object.fromEntries(fields.filter((f) => f.kind === "rubric").map((f) => [f.key, { score: 5, reason: "middle" }]));
      // Each metric's middle anchor scores 5.
      const measured = buildQualityScore({ template, statements: [], judgements: {}, metrics: {}, today }).inputs;
      const metrics = Object.fromEntries(
        fields.flatMap((f) => (f.kind === "metric" && !(f.key in measured) ? [[f.key, { value: f.anchors.find((a) => a.score === 5)!.at, source: "test", category: 2 }]] : [])),
      );
      const { result } = buildQualityScore({ template, statements: [], judgements, metrics, today });
      expect([template.id, result.total?.toString()]).toEqual([template.id, "50"]);
    }
  });
});

describe("suggestQualityTemplate", () => {
  it("picks a template from the sector and whether revenue is reported", () => {
    const cases: [string | null, string | null, string | null][] = [
      ["Real Estate", "10", "quality-reit"],
      ["Financials", "10", "quality-bank"],
      ["Materials", "500", "quality-producer"],
      ["Materials", null, "quality-explorer"],
      ["Energy", "0", "quality-explorer"],
      ["Health Care", null, "quality-biotech"],
      ["Health Care", "80", "quality-standard"],
      ["Information Technology", null, "quality-standard"],
      [null, "10", null],
    ];
    for (const [sector, revenue, id] of cases) {
      expect([sector, revenue, suggestQualityTemplate(sector, revenue === null ? null : toDecimal(revenue))?.templateId ?? null]).toEqual([sector, revenue, id]);
    }
    expect(suggestQualityTemplate("Materials", null)?.why).toBe("Sector Materials, no revenue stored");
  });

  it("reads revenue from the latest annual income statement", () => {
    expect(latestAnnualRevenue(statements)?.toString()).toBe("133.1");
    expect(latestAnnualRevenue([])).toBeNull();
  });
});

