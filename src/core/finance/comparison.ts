import { addMonths, compareDates, daysBetween, isAfter, type PlainDate } from "./dates";
import type { Decimal } from "./decimal";

/**
 * Company comparison maths (PRODUCT_SPEC §6, roadmap C1). Pure and deterministic.
 *
 * Two jobs:
 * 1. `alignPeriods` lines up each company's financial years so like is compared
 *    with like, and says where fiscal year ends, accounting standards, currencies
 *    or data availability differ.
 * 2. `assessComparison` compares companies metric by metric, groups the results
 *    into dimensions (profitability, growth, balance sheet...) and only names a
 *    strongest company when the evidence covers enough dimensions. It never ranks
 *    on a single metric and declines to rank when evidence is thin.
 *
 * The figures themselves (margins, ROIC, growth...) come from the finance
 * library's ratio functions; this file only compares them.
 */

export class ComparisonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ComparisonError";
  }
}

/** "unknown" when the source does not say; a comparison then flags the standards as possibly different. */
export type AccountingStandard = "IFRS" | "AASB" | "US GAAP" | "other" | "unknown";

/** One reported financial period of one company. */
export interface ComparablePeriod {
  /** Last day of the fiscal period, e.g. 2025-06-30 for an Australian FY2025. */
  readonly periodEnd: PlainDate;
  /** Length of the period in months (12 for annual, 6 for a half). */
  readonly months: number;
  /** The company's own label, e.g. "FY2025". */
  readonly label: string;
  readonly standard: AccountingStandard;
  /** Reporting currency (ISO code). */
  readonly currency: string;
  /** Where the figures came from, e.g. "sec_edgar, retrieved 2026-12-16"; shown beside the period. */
  readonly source?: string;
}

export interface CompanyPeriods {
  readonly companyId: string;
  readonly periods: readonly ComparablePeriod[];
}

export type AlignmentFlag =
  /** Fiscal year ends differ by more than three months: the periods only partly overlap. */
  | { readonly kind: "fiscal-year-end-gap"; readonly companyId: string; readonly months: number }
  /** No period of this company falls in the comparison year. */
  | { readonly kind: "missing-period"; readonly companyId: string }
  /** Companies report under different (or unknown) accounting standards (IFRS-based standards count as one family). */
  | { readonly kind: "different-standards"; readonly standards: readonly AccountingStandard[] }
  /** Companies report in different currencies; absolute amounts need converting before comparison. */
  | { readonly kind: "different-currencies"; readonly currencies: readonly string[] };

export interface AlignedRow {
  /** Period end of the reference company, which anchors this row. */
  readonly anchorEnd: PlainDate;
  /** The period chosen for each company, or null when it has none in the window. */
  readonly periods: ReadonlyMap<string, ComparablePeriod | null>;
  readonly flags: readonly AlignmentFlag[];
}

/** Gap above which two fiscal years count as materially misaligned. */
export const MATERIAL_FISCAL_GAP_MONTHS = 3;

/** Whole months between two period ends, rounded to the nearest month (30.4375-day months). */
export function monthsApart(a: PlainDate, b: PlainDate): number {
  return Math.round(Math.abs(daysBetween(a, b)) / 30.4375);
}

function standardFamily(s: AccountingStandard): string {
  // AASB is Australia's adoption of IFRS; treat them as one family.
  return s === "AASB" ? "IFRS" : s;
}

/**
 * Aligns annual periods across companies.
 *
 * The first company is the reference. For each of its annual periods (newest
 * first), each other company contributes the annual period whose end is closest
 * to the reference's end and no more than six months away, so every period is
 * used at most once per company. Ties go to the earlier period end. Half-year
 * and other non-annual periods are ignored.
 */
export function alignPeriods(companies: readonly CompanyPeriods[], maxRows = 5): AlignedRow[] {
  if (companies.length < 2) throw new ComparisonError("A comparison needs at least two companies.");
  const ids = new Set<string>();
  for (const c of companies) {
    if (ids.has(c.companyId)) throw new ComparisonError(`Company ${c.companyId} appears twice.`);
    ids.add(c.companyId);
    for (const p of c.periods) {
      if (!Number.isInteger(p.months) || p.months <= 0) throw new ComparisonError(`Period ${p.label} of ${c.companyId} has an invalid length.`);
    }
  }
  const annual = (c: CompanyPeriods) =>
    [...c.periods].filter((p) => p.months === 12).sort((a, b) => compareDates(b.periodEnd, a.periodEnd));

  const reference = companies[0]!;
  const used = new Map<string, Set<PlainDate>>(companies.map((c) => [c.companyId, new Set<PlainDate>()]));
  const rows: AlignedRow[] = [];

  for (const anchor of annual(reference).slice(0, maxRows)) {
    const periods = new Map<string, ComparablePeriod | null>();
    const flags: AlignmentFlag[] = [];
    const windowStart = addMonths(anchor.periodEnd, -6);
    const windowEnd = addMonths(anchor.periodEnd, 6);

    for (const c of companies) {
      if (c === reference) {
        periods.set(c.companyId, anchor);
        continue;
      }
      const taken = used.get(c.companyId)!;
      let best: ComparablePeriod | null = null;
      for (const p of annual(c)) {
        if (taken.has(p.periodEnd)) continue;
        if (isAfter(windowStart, p.periodEnd) || isAfter(p.periodEnd, windowEnd)) continue;
        const gap = Math.abs(daysBetween(anchor.periodEnd, p.periodEnd));
        const bestGap = best ? Math.abs(daysBetween(anchor.periodEnd, best.periodEnd)) : Infinity;
        if (gap < bestGap || (gap === bestGap && best && compareDates(p.periodEnd, best.periodEnd) < 0)) best = p;
      }
      periods.set(c.companyId, best);
      if (!best) {
        flags.push({ kind: "missing-period", companyId: c.companyId });
        continue;
      }
      taken.add(best.periodEnd);
      const gapMonths = monthsApart(anchor.periodEnd, best.periodEnd);
      if (gapMonths > MATERIAL_FISCAL_GAP_MONTHS) flags.push({ kind: "fiscal-year-end-gap", companyId: c.companyId, months: gapMonths });
    }

    const present = [...periods.values()].filter((p): p is ComparablePeriod => p !== null);
    const standards = [...new Set(present.map((p) => p.standard))];
    if (new Set(standards.map(standardFamily)).size > 1 || standards.includes("unknown")) flags.push({ kind: "different-standards", standards });
    const currencies = [...new Set(present.map((p) => p.currency))];
    if (currencies.length > 1) flags.push({ kind: "different-currencies", currencies });

    rows.push({ anchorEnd: anchor.periodEnd, periods, flags });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Metric comparison and conclusions

export type Dimension =
  | "profitability"
  | "growth"
  | "cash-flow"
  | "returns-on-capital"
  | "balance-sheet"
  | "valuation"
  | "expected-return";

export interface MetricDefinition {
  readonly key: string;
  readonly label: string;
  readonly dimension: Dimension;
  /** Whether a higher value is better (margins) or worse (debt to equity, P/E). */
  readonly higherIsBetter: boolean;
  /**
   * Smallest difference that counts as a real difference, in the metric's own
   * units (e.g. "0.01" for one percentage point on a ratio). Smaller gaps are ties.
   */
  readonly materialDifference: Decimal;
}

/** A metric value for one company, or null with the reason it is missing. */
export type MetricValue = { readonly value: Decimal } | { readonly value: null; readonly reason: string };

export interface MetricComparison {
  readonly metric: MetricDefinition;
  /** Companies with the best value (several when within the material difference), or empty when not comparable. */
  readonly leaders: readonly string[];
  /** Companies missing this metric, with reasons. */
  readonly missing: ReadonlyMap<string, string>;
  readonly comparable: boolean;
}

/**
 * Compares one metric across companies. Comparable only when every company has
 * a value: a leader among the companies that happen to have data would be
 * misleading. Companies within `materialDifference` of the best value share the lead;
 * when every company is within it, the metric is a tie (no leaders).
 */
export function compareMetric(metric: MetricDefinition, values: ReadonlyMap<string, MetricValue>): MetricComparison {
  if (metric.materialDifference.isNegative()) throw new ComparisonError(`Material difference for ${metric.key} is negative.`);
  const missing = new Map<string, string>();
  const present: [string, Decimal][] = [];
  for (const [id, v] of values) {
    if (v.value === null) missing.set(id, v.reason);
    else present.push([id, v.value]);
  }
  if (values.size < 2 || missing.size > 0) return { metric, leaders: [], missing, comparable: false };

  const better = (a: Decimal, b: Decimal) => (metric.higherIsBetter ? a.greaterThan(b) : a.lessThan(b));
  let best = present[0]![1];
  for (const [, v] of present) if (better(v, best)) best = v;
  const leaders = present.filter(([, v]) => v.minus(best).abs().lessThanOrEqualTo(metric.materialDifference)).map(([id]) => id);
  return { metric, leaders: leaders.length === present.length ? [] : leaders.sort(), missing, comparable: true };
}

export interface DimensionResult {
  readonly dimension: Dimension;
  readonly metrics: readonly MetricComparison[];
  /** Comparable metrics led by each company (shared leads count for each sharer). */
  readonly leads: ReadonlyMap<string, number>;
  /** Company leading most comparable metrics in this dimension, or null on a tie or no data. */
  readonly leader: string | null;
  readonly comparableMetrics: number;
}

export type Conclusion =
  | { readonly kind: "strongest"; readonly companyId: string; readonly dimensionsLed: number; readonly dimensionsCovered: number }
  | { readonly kind: "no-clear-leader"; readonly dimensionsCovered: number }
  | { readonly kind: "insufficient-evidence"; readonly reasons: readonly string[] };

export interface ComparisonAssessment {
  readonly dimensions: readonly DimensionResult[];
  readonly conclusion: Conclusion;
}

export interface AssessmentRules {
  /** Dimensions that must have comparable metrics before any company is named strongest. */
  readonly minDimensions: number;
  /** Comparable metrics in total before any company is named strongest. */
  readonly minMetrics: number;
}

/** Defaults: at least three dimensions and five comparable metrics (spec: never rank on a single metric). */
export const DEFAULT_ASSESSMENT_RULES: AssessmentRules = { minDimensions: 3, minMetrics: 5 };

/**
 * Assesses companies across metrics. A company is named strongest only when the
 * evidence covers enough dimensions and metrics and it leads a strict majority of
 * the covered dimensions. Otherwise the result says why no company is named.
 */
export function assessComparison(
  companyIds: readonly string[],
  metrics: readonly MetricDefinition[],
  values: ReadonlyMap<string, ReadonlyMap<string, MetricValue>>,
  rules: AssessmentRules = DEFAULT_ASSESSMENT_RULES,
): ComparisonAssessment {
  if (companyIds.length < 2) throw new ComparisonError("A comparison needs at least two companies.");
  if (rules.minDimensions < 2 || rules.minMetrics < 2) throw new ComparisonError("Rules must require at least two dimensions and two metrics.");
  const keys = new Set<string>();
  for (const m of metrics) {
    if (keys.has(m.key)) throw new ComparisonError(`Metric ${m.key} is listed twice.`);
    keys.add(m.key);
  }

  const order: Dimension[] = [];
  const grouped = new Map<Dimension, MetricComparison[]>();
  for (const m of metrics) {
    const perCompany = new Map<string, MetricValue>();
    for (const id of companyIds) perCompany.set(id, values.get(id)?.get(m.key) ?? { value: null, reason: "No data" });
    if (!grouped.has(m.dimension)) {
      grouped.set(m.dimension, []);
      order.push(m.dimension);
    }
    grouped.get(m.dimension)!.push(compareMetric(m, perCompany));
  }

  const dimensions: DimensionResult[] = order.map((dimension) => {
    const results = grouped.get(dimension)!;
    const leads = new Map<string, number>(companyIds.map((id) => [id, 0]));
    const comparable = results.filter((r) => r.comparable);
    for (const r of comparable) for (const id of r.leaders) leads.set(id, leads.get(id)! + 1);
    const top = Math.max(...leads.values());
    const topIds = [...leads].filter(([, n]) => n === top).map(([id]) => id);
    return { dimension, metrics: results, leads, leader: top > 0 && topIds.length === 1 ? topIds[0]! : null, comparableMetrics: comparable.length };
  });

  const covered = dimensions.filter((d) => d.comparableMetrics > 0);
  const totalMetrics = covered.reduce((n, d) => n + d.comparableMetrics, 0);
  const reasons: string[] = [];
  if (covered.length < rules.minDimensions) reasons.push(`Only ${covered.length} of the required ${rules.minDimensions} dimensions have comparable data for every company.`);
  if (totalMetrics < rules.minMetrics) reasons.push(`Only ${totalMetrics} of the required ${rules.minMetrics} metrics have comparable data for every company.`);
  if (reasons.length > 0) return { dimensions, conclusion: { kind: "insufficient-evidence", reasons } };

  const dimensionLeads = new Map<string, number>(companyIds.map((id) => [id, 0]));
  for (const d of covered) if (d.leader) dimensionLeads.set(d.leader, dimensionLeads.get(d.leader)! + 1);
  for (const [id, n] of dimensionLeads) {
    if (n * 2 > covered.length) {
      return { dimensions, conclusion: { kind: "strongest", companyId: id, dimensionsLed: n, dimensionsCovered: covered.length } };
    }
  }
  return { dimensions, conclusion: { kind: "no-clear-leader", dimensionsCovered: covered.length } };
}
