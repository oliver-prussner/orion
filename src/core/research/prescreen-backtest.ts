import { toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { prescreenCompany, rankPrescreens, type PrescreenResult } from "./prescreen";
import { universeCompanyFigures, type UniverseFigure } from "./universe";

/**
 * Does the discovery pre-screen (D-048) pick businesses that stay good? A
 * fundamentals-only backtest on free SEC frames: companies are pre-screened on
 * years Y-1 and Y as the monthly job would have, then their figures two years
 * later (Y+2) are compared between the top tenth and the rest. Prices are not
 * used: there is no free multi-year price history for the whole US market, so
 * this checks business quality persisting, not share-price returns.
 */

export interface CohortOutcome {
  readonly companies: number;
  /** Share still reporting revenue in year Y+2 (a crude survival measure). */
  readonly stillReporting: Decimal | null;
  /** Median yearly revenue growth from Y to Y+2, among those still reporting. */
  readonly medianRevenueGrowth: Decimal | null;
  /** Median operating margin in Y+2. */
  readonly medianOperatingMargin: Decimal | null;
  /** Share with positive free cash flow in Y+2, among those with both figures. */
  readonly positiveFreeCashFlow: Decimal | null;
}

export interface BacktestYear {
  readonly baseYear: number;
  readonly prescreened: number;
  readonly top: CohortOutcome;
  readonly rest: CohortOutcome;
}

/** Top tenth of the ranked pre-screen (at least one company). */
export const TOP_SHARE = toDecimal("0.1");

export function median(values: readonly Decimal[]): Decimal | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a.comparedTo(b));
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : s[mid - 1]!.plus(s[mid]!).dividedBy(2);
}

const share = (hits: number, of: number) => (of === 0 ? null : toDecimal(hits).dividedBy(of));

/** Outcomes in year `later` for the given companies, from that year's and the base year's figures. */
export function cohortOutcome(ciks: readonly string[], byCik: ReadonlyMap<string, readonly UniverseFigure[]>, baseYear: number, later: number): CohortOutcome {
  let reporting = 0;
  let fcfKnown = 0;
  let fcfPositive = 0;
  const growth: Decimal[] = [];
  const margins: Decimal[] = [];
  for (const cik of ciks) {
    const periods = universeCompanyFigures(cik, byCik.get(cik) ?? [], [baseYear, later]).periods;
    const base = periods.find((p) => p.fiscalPeriod === `CY${baseYear}`);
    const end = periods.find((p) => p.fiscalPeriod === `CY${later}`);
    const revenue = end?.lines.revenue;
    if (!end || !revenue) continue;
    reporting += 1;
    const start = base?.lines.revenue;
    if (start && start.greaterThan(0) && revenue.greaterThan(0)) growth.push(revenue.dividedBy(start).pow(toDecimal(1).dividedBy(later - baseYear)).minus(1));
    if (end.lines.operating_income && revenue.greaterThan(0)) margins.push(end.lines.operating_income.dividedBy(revenue));
    const ocf = end.lines.operating_cash_flow;
    const capex = end.lines.capital_expenditure;
    if (ocf && capex) {
      fcfKnown += 1;
      if (ocf.minus(capex).greaterThan(0)) fcfPositive += 1;
    }
  }
  return {
    companies: ciks.length,
    stillReporting: share(reporting, ciks.length),
    medianRevenueGrowth: median(growth),
    medianOperatingMargin: median(margins),
    positiveFreeCashFlow: share(fcfPositive, fcfKnown),
  };
}

/** One base year: pre-screen on Y-1 and Y, outcomes in Y+2, top tenth against the rest. */
export function backtestYear(figures: readonly UniverseFigure[], baseYear: number, asOf: PlainDate, source = "SEC XBRL frames"): BacktestYear {
  const byCik = new Map<string, UniverseFigure[]>();
  for (const f of figures) byCik.set(f.cik, [...(byCik.get(f.cik) ?? []), f]);
  const results: PrescreenResult[] = [];
  for (const [cik, list] of byCik) {
    const r = prescreenCompany(universeCompanyFigures(cik, list, [baseYear - 1, baseYear]), asOf, source);
    if (r) results.push(r);
  }
  const ranked = rankPrescreens(results).map((r) => r.cik);
  const topCount = Math.max(1, Math.ceil(ranked.length * TOP_SHARE.toNumber()));
  return {
    baseYear,
    prescreened: ranked.length,
    top: cohortOutcome(ranked.slice(0, topCount), byCik, baseYear, baseYear + 2),
    rest: cohortOutcome(ranked.slice(topCount), byCik, baseYear, baseYear + 2),
  };
}

/** Plain-text lines for a log: aggregates only, never a company. */
export function backtestReport(years: readonly BacktestYear[]): string[] {
  const pct = (d: Decimal | null) => (d === null ? "n/a" : `${d.times(100).toFixed(1)}%`);
  const row = (label: string, c: CohortOutcome) =>
    `  ${label}: ${c.companies} companies; still reporting ${pct(c.stillReporting)}; median revenue growth ${pct(c.medianRevenueGrowth)} a year; median operating margin ${pct(c.medianOperatingMargin)}; positive free cash flow ${pct(c.positiveFreeCashFlow)}`;
  return years.flatMap((y) => [`Pre-screen CY${y.baseYear} (${y.prescreened} companies), outcomes in CY${y.baseYear + 2}:`, row("top tenth", y.top), row("rest", y.rest)]);
}
