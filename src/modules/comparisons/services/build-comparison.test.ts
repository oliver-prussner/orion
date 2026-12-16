import { describe, expect, it } from "vitest";
import { plainDate, toDecimal, type MetricValue, type ComparablePeriod } from "@/core/finance";
import { buildComparison, COMPARISON_METRICS, noFinancialData, type ComparisonDataSource } from "./build-comparison";

// Fixture figures are made up for tests.
const period = (end: string, currency = "AUD"): ComparablePeriod => ({ periodEnd: plainDate(end), months: 12, label: `FY${end.slice(0, 4)}`, standard: "AASB", currency });

function fixtureSource(data: Record<string, { periods: ComparablePeriod[]; metrics: Record<string, string> }>): ComparisonDataSource {
  return {
    periods: async (id) => data[id]?.periods ?? [],
    metrics: async (id, p) => {
      expect(data[id]!.periods).toContain(p);
      return new Map(Object.entries(data[id]!.metrics).map(([k, v]): [string, MetricValue] => [k, { value: toDecimal(v) }]));
    },
  };
}

const companies = [
  { securityId: "a", label: "ASX:AAA" },
  { securityId: "b", label: "ASX:BBB" },
];

describe("buildComparison", () => {
  it("says no statements are stored when the data source is empty", async () => {
    const r = await buildComparison(companies, noFinancialData);
    expect(r.rows).toEqual([]);
    expect(r.assessment.conclusion.kind).toBe("insufficient-evidence");
    expect(r.assessment.conclusion.kind === "insufficient-evidence" && r.assessment.conclusion.reasons[0]).toBe("No financial statements are stored yet for ASX:AAA, ASX:BBB.");
  });

  it("assesses the latest aligned year with fixture figures", async () => {
    // A: stronger margins, returns and cash flow. B: faster growth, less debt.
    const source = fixtureSource({
      a: { periods: [period("2024-06-30"), period("2025-06-30")], metrics: { gross_margin: "0.55", net_margin: "0.20", roic: "0.22", fcf_margin: "0.18", revenue_growth: "0.04", debt_to_equity: "0.9" } },
      b: { periods: [period("2025-06-30")], metrics: { gross_margin: "0.35", net_margin: "0.08", roic: "0.10", fcf_margin: "0.06", revenue_growth: "0.15", debt_to_equity: "0.2" } },
    });
    const r = await buildComparison(companies, source);
    expect(r.rows.map((row) => row.anchorEnd)).toEqual(["2025-06-30", "2024-06-30"]);
    expect(r.assessment.conclusion).toEqual({ kind: "strongest", companyId: "a", dimensionsLed: 3, dimensionsCovered: 5 });
  });

  it("uses unique metric keys", () => {
    expect(new Set(COMPARISON_METRICS.map((m) => m.key)).size).toBe(COMPARISON_METRICS.length);
  });
});
