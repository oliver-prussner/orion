import { computeScore, toDecimal, type Decimal, type InputEvidence, type PlainDate, type ScoreInputs, type ScoreResult, type ScoreTemplate } from "@/core/finance";
import type { UniverseCompanyFigures } from "./universe";

/**
 * Discovery pre-screen (issue #203, intelligence design Phase 1): a quick
 * quality reading for every US filer from the two years of SEC frames figures
 * in the universe (D-047), so Orion can put the most promising companies it
 * does not follow yet in front of ollie. It uses the scoring engine with its
 * own small template of measured figures only; it is not a quality score
 * (those need the full template, judgement and five years of figures) and is
 * never stored as a score run. Weights and thresholds are stated judgement,
 * untested, like the D-041 templates.
 */

export const PRESCREEN_TEMPLATE: ScoreTemplate = {
  id: "us-prescreen",
  version: 1,
  kind: "quality",
  label: "Discovery pre-screen: US filers, two years of SEC figures (untested)",
  pillars: [
    {
      key: "profitability",
      label: "Profitability",
      weight: 35,
      why: "A business that already earns good margins and returns on equity has something worth researching.",
      subFactors: [
        { key: "operating_margin", label: "Operating margin", kind: "metric", unit: "fraction (0.15 = 15%)", anchors: [{ at: "0", score: 0 }, { at: "0.10", score: 5 }, { at: "0.25", score: 10 }] },
        { key: "return_on_equity", label: "Return on equity", kind: "metric", unit: "fraction", anchors: [{ at: "0.05", score: 0 }, { at: "0.12", score: 5 }, { at: "0.25", score: 10 }] },
      ],
    },
    {
      key: "cash",
      label: "Cash generation",
      weight: 25,
      why: "Profits that turn into free cash flow are real; profits that do not need explaining.",
      subFactors: [
        { key: "fcf_margin", label: "Free cash flow margin", kind: "metric", unit: "fraction", anchors: [{ at: "0", score: 0 }, { at: "0.08", score: 5 }, { at: "0.20", score: 10 }] },
        { key: "fcf_conversion", label: "Free cash flow / net income", kind: "metric", unit: "fraction", anchors: [{ at: "0.3", score: 0 }, { at: "0.8", score: 5 }, { at: "1.1", score: 10 }] },
      ],
    },
    {
      key: "growth",
      label: "Growth",
      weight: 20,
      why: "Growth at good margins is what compounds.",
      subFactors: [{ key: "revenue_growth", label: "Revenue growth, latest year", kind: "metric", unit: "fraction", anchors: [{ at: "0", score: 0 }, { at: "0.08", score: 5 }, { at: "0.25", score: 10 }] }],
    },
    {
      key: "balance_sheet",
      label: "Balance sheet",
      weight: 20,
      why: "Little debt leaves room for a bad year.",
      subFactors: [{ key: "debt_to_equity", label: "Debt to equity", kind: "metric", unit: "times", anchors: [{ at: "0.3", score: 10 }, { at: "1", score: 5 }, { at: "2", score: 0 }] }],
    },
  ],
};

const PRESCREEN_KEYS = PRESCREEN_TEMPLATE.pillars.flatMap((p) => p.subFactors.map((f) => f.key));

/** Companies smaller than this (latest revenue, US dollars) are left out: too small to research well from SEC figures alone. */
export const MIN_PRESCREEN_REVENUE = toDecimal("100000000");
/**
 * SIC industries the pre-screen cannot judge (D-076): banks, lenders, brokers and insurers (6000-6499), blank-cheque
 * companies (6770) and property (6500-6599, 6798). Customers' money passes through their cash flow and their revenue
 * and debt mean something else, so margins and spare cash flatter them; they have their own quality templates.
 */
export function prescreenFitsIndustry(sic: string): boolean {
  const code = Number(sic);
  return !((code >= 6000 && code <= 6599) || code === 6770 || code === 6798);
}

/** At most this many new candidates a run, so discovery does not flood the idea pipeline or the security master. */
export const DISCOVERY_CANDIDATES = 15;

export interface PrescreenResult {
  readonly cik: string;
  readonly result: ScoreResult;
  /** Sub-factors with a figure, out of the template's six. */
  readonly measured: number;
  readonly factors: number;
  readonly periodEnd: PlainDate;
  readonly revenue: Decimal;
  /** The values used, by sub-factor key. */
  readonly values: Readonly<Record<string, Decimal>>;
}

/**
 * Pre-screens one company; null when it has no latest year, too little
 * revenue, fewer than half the factors measured (confidence D), or a profit or
 * operating cash flow above its revenue: then the revenue stored is only part
 * of the business, or the year was a one-off (D-076).
 */
export function prescreenCompany(
  figures: Pick<UniverseCompanyFigures, "cik" | "periods" | "ratios">,
  asOf: PlainDate,
  source: string,
  options: {
    /** Revenue floor in the figures' currency; US$100m by default. */
    minRevenue?: Decimal;
    /** Evidence category: 2 for filed figures (SEC), 7 for provider-standardised ones not checked against the report. */
    category?: number;
    /** When the figures became known; the period end by default. */
    knownAt?: PlainDate;
  } = {},
): PrescreenResult | null {
  const latest = figures.periods.at(-1);
  const revenue = latest?.lines.revenue;
  if (!latest || !revenue || revenue.lessThan(options.minRevenue ?? MIN_PRESCREEN_REVENUE)) return null;
  const { operating_income, net_income, operating_cash_flow } = latest.lines;
  if ([operating_income, net_income, operating_cash_flow].some((x) => x?.greaterThan(revenue))) return null;
  // Figures not yet known on the pre-screen date (a year that ends later) are left out, never scored with look-ahead.
  if ((options.knownAt ?? latest.periodEnd) > asOf) return null;
  const evidence: InputEvidence = { asOf: options.knownAt ?? latest.periodEnd, category: options.category ?? 2, source, period: latest.fiscalPeriod };
  const inputs: Record<string, ScoreInputs[string]> = {};
  const values: Record<string, Decimal> = {};
  for (const key of PRESCREEN_KEYS) {
    const r = figures.ratios.find((x) => x.metric === key && x.fiscalPeriodEnd === latest.periodEnd);
    if (!r || r.value === null) continue;
    inputs[key] = { kind: "metric", value: r.value, evidence };
    values[key] = r.value;
  }
  const result = computeScore(PRESCREEN_TEMPLATE, inputs, asOf);
  if (result.total === null) return null;
  return { cik: figures.cik, result, measured: Object.keys(values).length, factors: PRESCREEN_KEYS.length, periodEnd: latest.periodEnd, revenue, values };
}

/** Highest pre-screen first; ties go to the larger company, then the CIK. */
export function rankPrescreens(results: readonly PrescreenResult[]): PrescreenResult[] {
  return [...results].sort((a, b) => b.result.total!.comparedTo(a.result.total!) || b.revenue.comparedTo(a.revenue) || a.cik.localeCompare(b.cik));
}

const percent = (d: Decimal) => `${d.times(100).toFixed(1)}%`;

/** The measured values in words, in template order, e.g. "Operating margin 18.2%". Debt that was not found is said, since it can hide heavy borrowing. */
export function prescreenValueLines(r: Pick<PrescreenResult, "values">): string[] {
  return PRESCREEN_TEMPLATE.pillars.flatMap((p) =>
    p.subFactors.flatMap((f) => {
      const v = r.values[f.key];
      if (!v) return f.key === "debt_to_equity" ? [`${f.label} not found: check borrowings first`] : [];
      return [`${f.label} ${f.key === "debt_to_equity" ? `${v.toFixed(2)}x` : percent(v)}`];
    }),
  );
}
