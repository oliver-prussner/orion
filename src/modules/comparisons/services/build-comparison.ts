import {
  alignPeriods,
  assessComparison,
  DEFAULT_ASSESSMENT_RULES,
  toDecimal,
  type AlignedRow,
  type AssessmentRules,
  type ComparisonAssessment,
  type MetricDefinition,
  type MetricValue,
  type ComparablePeriod,
} from "@/core/finance";

/**
 * Builds a comparison for a set of companies: aligns their financial years and
 * assesses the most recent aligned year. Figures come from a data source so the
 * module never reaches a database or provider directly; the real source reads
 * the financial-data store (B6, issues #38 and #39) once it exists.
 */

export interface ComparisonCompany {
  readonly securityId: string;
  /** Display label such as "ASX:BHP". */
  readonly label: string;
}

export interface ComparisonDataSource {
  /** Reported periods stored for a company (any order). */
  periods(securityId: string): Promise<readonly ComparablePeriod[]>;
  /** Metric values for one company's period, keyed by metric key. */
  metrics(securityId: string, period: ComparablePeriod): Promise<ReadonlyMap<string, MetricValue>>;
}

/**
 * The metrics Orion compares, keyed by the finance library's ratio codes
 * (RATIO_DEFINITIONS). All are ratios or multiples, so different reporting
 * currencies do not matter. Material differences: one percentage point on
 * margins and returns, two on growth, five on cash conversion, 0.1 on leverage
 * and 0.5x on interest cover.
 */
export const COMPARISON_METRICS: readonly MetricDefinition[] = [
  { key: "gross_margin", label: "Gross margin", dimension: "profitability", higherIsBetter: true, materialDifference: toDecimal("0.01") },
  { key: "operating_margin", label: "Operating (EBIT) margin", dimension: "profitability", higherIsBetter: true, materialDifference: toDecimal("0.01") },
  { key: "net_margin", label: "Net margin", dimension: "profitability", higherIsBetter: true, materialDifference: toDecimal("0.01") },
  { key: "revenue_growth", label: "Revenue growth", dimension: "growth", higherIsBetter: true, materialDifference: toDecimal("0.02") },
  { key: "fcf_margin", label: "Free cash flow margin", dimension: "cash-flow", higherIsBetter: true, materialDifference: toDecimal("0.01") },
  { key: "fcf_conversion", label: "Cash conversion", dimension: "cash-flow", higherIsBetter: true, materialDifference: toDecimal("0.05") },
  { key: "roic", label: "Return on invested capital", dimension: "returns-on-capital", higherIsBetter: true, materialDifference: toDecimal("0.01") },
  { key: "return_on_equity", label: "Return on equity", dimension: "returns-on-capital", higherIsBetter: true, materialDifference: toDecimal("0.01") },
  { key: "net_debt_to_ebitda", label: "Net debt / EBITDA", dimension: "balance-sheet", higherIsBetter: false, materialDifference: toDecimal("0.1") },
  { key: "debt_to_equity", label: "Debt to equity", dimension: "balance-sheet", higherIsBetter: false, materialDifference: toDecimal("0.1") },
  { key: "interest_cover", label: "Interest cover", dimension: "balance-sheet", higherIsBetter: true, materialDifference: toDecimal("0.5") },
];

export interface ComparisonResult {
  readonly companies: readonly ComparisonCompany[];
  readonly rows: readonly AlignedRow[];
  /** Metric values used for the assessment, per company. */
  readonly values: ReadonlyMap<string, ReadonlyMap<string, MetricValue>>;
  readonly assessment: ComparisonAssessment;
}

export async function buildComparison(
  companies: readonly ComparisonCompany[],
  source: ComparisonDataSource,
  rules: AssessmentRules = DEFAULT_ASSESSMENT_RULES,
): Promise<ComparisonResult> {
  const withPeriods = await Promise.all(companies.map(async (c) => ({ companyId: c.securityId, periods: await source.periods(c.securityId) })));
  const rows = alignPeriods(withPeriods);
  const ids = companies.map((c) => c.securityId);
  const values = new Map<string, ReadonlyMap<string, MetricValue>>();
  const latest = rows[0];

  if (latest) {
    for (const id of ids) {
      const period = latest.periods.get(id);
      values.set(id, period ? await source.metrics(id, period) : new Map());
    }
  }

  const assessment = assessComparison(ids, COMPARISON_METRICS, values, rules);
  const missing = companies.filter((c) => withPeriods.find((w) => w.companyId === c.securityId)!.periods.length === 0);
  if (missing.length > 0 && assessment.conclusion.kind === "insufficient-evidence") {
    const note = `No financial statements are stored yet for ${missing.map((c) => c.label).join(", ")}.`;
    return { companies, rows, values, assessment: { ...assessment, conclusion: { kind: "insufficient-evidence", reasons: [note, ...assessment.conclusion.reasons] } } };
  }
  return { companies, rows, values, assessment };
}

/** Used until the financial-data store exists: every company has no statements. */
export const noFinancialData: ComparisonDataSource = {
  periods: async () => [],
  metrics: async () => new Map(),
};
