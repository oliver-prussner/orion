import { freeCashFlow, looksLikeSplit, toDecimal, type Decimal, type PlainDate, type ReportedPeriod } from "@/core/finance";

/**
 * Inflection screen (issue #203): flags businesses that are turning up, as
 * opposed to the pre-screen (D-048), which finds businesses that are already
 * good. Four free checks from three years of SEC figures (D-047 universe):
 * revenue growth speeding up, operating margin widening, free cash flow turning
 * positive and the diluted share count falling. Insider buying is a fifth
 * check, looked up from SEC Form 4 only for the best-ranked flagged companies
 * (reading every filer's Form 4s would be too many requests).
 * Thresholds are stated judgement, checked by the backtest, not fitted.
 */

export const INFLECTION_CHECKS = ["revenue_acceleration", "margin_expansion", "fcf_turned_positive", "share_count_falling", "insider_buying"] as const;
export type InflectionCheck = (typeof INFLECTION_CHECKS)[number];

export const INFLECTION_LABELS: Record<InflectionCheck, string> = {
  revenue_acceleration: "Revenue growth speeding up",
  margin_expansion: "Operating margin widening",
  fcf_turned_positive: "Free cash flow turned positive",
  share_count_falling: "Share count falling",
  insider_buying: "Insiders buying",
};

/** On-market insider purchases (SEC Form 4 code P, not under a 10b5-1 plan) worth at least this in the lookback count as insiders buying. */
export const INSIDER_BUY_MIN_USD = toDecimal("100000");
export const INSIDER_LOOKBACK_DAYS = 90;

/** Growth this year at least this many points above last year's, and at least MIN_GROWTH. */
export const ACCELERATION_POINTS = toDecimal("0.05");
export const MIN_GROWTH = toDecimal("0.10");
/** Operating margin up at least this many points. */
export const MARGIN_POINTS = toDecimal("0.03");
/** Diluted shares down at least this much (buybacks, not noise). */
export const SHARE_FALL = toDecimal("0.02");
/** Companies smaller than this (latest revenue, US dollars) are left out; smaller than the pre-screen's floor, to find companies earlier. */
export const MIN_INFLECTION_REVENUE = toDecimal("50000000");
/** At least this many checks must pass to be flagged. */
export const MIN_CHECKS = 2;

export interface InflectionResult {
  readonly cik: string;
  readonly passed: readonly InflectionCheck[];
  /** Checks Orion had the figures for. */
  readonly measured: readonly InflectionCheck[];
  readonly revenue: Decimal;
  readonly revenueGrowth: Decimal | null;
  readonly period: string;
  readonly periodEnd: PlainDate;
  /** "Revenue growth 8.0% -> 21.0%" lines for the passed checks. */
  readonly lines: readonly string[];
}

const pct = (d: Decimal) => `${d.times(100).toFixed(1)}%`;
const growth = (from: Decimal | undefined, to: Decimal | undefined) => (from && to && from.greaterThan(0) ? to.dividedBy(from).minus(1) : null);
const margin = (p: ReportedPeriod | undefined) => {
  const r = p?.lines.revenue;
  const o = p?.lines.operating_income;
  return r && o && r.greaterThan(0) ? o.dividedBy(r) : null;
};
const fcf = (p: ReportedPeriod | undefined) => (p ? freeCashFlow(p.lines) : null);

/**
 * Inflection checks on three consecutive years (oldest first; the oldest needs
 * revenue only). Null when the latest year is missing, too small, not known on
 * `asOf`, or fewer than MIN_CHECKS checks pass.
 */
export function inflectionCompany(cik: string, periods: readonly ReportedPeriod[], asOf: PlainDate, minRevenue: Decimal = MIN_INFLECTION_REVENUE): InflectionResult | null {
  const [older, prior, latest] = periods.length >= 3 ? periods.slice(-3) : [undefined, ...periods.slice(-2)];
  const revenue = latest?.lines.revenue;
  if (!latest || !prior || !revenue || revenue.lessThan(minRevenue) || latest.periodEnd > asOf) return null;
  const passed: InflectionCheck[] = [];
  const measured: InflectionCheck[] = [];
  const lines: string[] = [];

  const g1 = growth(older?.lines.revenue, prior.lines.revenue);
  const g2 = growth(prior.lines.revenue, revenue);
  if (g1 !== null && g2 !== null) {
    measured.push("revenue_acceleration");
    if (g2.greaterThanOrEqualTo(MIN_GROWTH) && g2.minus(g1).greaterThanOrEqualTo(ACCELERATION_POINTS)) {
      passed.push("revenue_acceleration");
      lines.push(`Revenue growth ${pct(g1)} -> ${pct(g2)}`);
    }
  }
  const m1 = margin(prior);
  const m2 = margin(latest);
  if (m1 !== null && m2 !== null) {
    measured.push("margin_expansion");
    if (m2.minus(m1).greaterThanOrEqualTo(MARGIN_POINTS)) {
      passed.push("margin_expansion");
      lines.push(`Operating margin ${pct(m1)} -> ${pct(m2)}`);
    }
  }
  const f1 = fcf(prior);
  const f2 = fcf(latest);
  if (f1 !== null && f2 !== null) {
    measured.push("fcf_turned_positive");
    if (f1.lessThanOrEqualTo(0) && f2.greaterThan(0)) {
      passed.push("fcf_turned_positive");
      lines.push(`Free cash flow turned positive (US$${f1.dividedBy(1e6).toFixed(0)}m -> US$${f2.dividedBy(1e6).toFixed(0)}m)`);
    }
  }
  const s1 = prior.lines.diluted_shares;
  const s2 = latest.lines.diluted_shares;
  // A consolidation of shares is not a buyback (D-130).
  if (s1 && s2 && s1.greaterThan(0) && !looksLikeSplit(prior, latest)) {
    measured.push("share_count_falling");
    const change = s2.dividedBy(s1).minus(1);
    if (change.lessThanOrEqualTo(SHARE_FALL.negated())) {
      passed.push("share_count_falling");
      lines.push(`Diluted shares ${pct(change)}`);
    }
  }
  if (passed.length < MIN_CHECKS) return null;
  return { cik, passed, measured, revenue, revenueGrowth: g2, period: latest.fiscalPeriod, periodEnd: latest.periodEnd, lines };
}

/** Most checks passed first, then faster revenue growth, then the larger company. */
export function rankInflections(results: readonly InflectionResult[]): InflectionResult[] {
  const g = (r: InflectionResult) => r.revenueGrowth ?? toDecimal(-1);
  return [...results].sort((a, b) => b.passed.length - a.passed.length || g(b).comparedTo(g(a)) || b.revenue.comparedTo(a.revenue) || a.cik.localeCompare(b.cik));
}

/**
 * Adds the insider-buying check from a Form 4 lookup: `boughtUsd` is the value
 * of on-market purchases not under a plan in the lookback, or null when it
 * could not be read (then the check is not measured).
 */
export function withInsiderBuying(r: InflectionResult, boughtUsd: Decimal | null): InflectionResult {
  if (boughtUsd === null) return r;
  const passed = boughtUsd.greaterThanOrEqualTo(INSIDER_BUY_MIN_USD);
  return {
    ...r,
    measured: [...r.measured, "insider_buying"],
    passed: passed ? [...r.passed, "insider_buying"] : r.passed,
    lines: passed ? [...r.lines, `Insiders bought about US$${boughtUsd.dividedBy(1000).toFixed(0)}k on market in the last ${INSIDER_LOOKBACK_DAYS} days`] : r.lines,
  };
}
