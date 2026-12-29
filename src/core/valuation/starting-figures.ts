import { computeRatios, liquidFunds, toDecimal, type Decimal, type RatioValue, type ReportedPeriod } from "@/core/finance";

/**
 * The base year of a first valuation, from the latest stored annual accounts
 * (issue #45): reported figures and last year's ratios only. Growth, discount
 * rates and everything about the future stay for whoever values the company,
 * because Orion never invents assumptions. Shared by the valuation form and the
 * Claude connector. Pure.
 */
export interface StartingFigures {
  readonly currency: string;
  readonly baseYear: string;
  /** Label of the first forecast year, e.g. "FY2027". */
  readonly firstYear: string;
  /** Whole currency units; null when the accounts lack the line. */
  readonly revenue: Decimal | null;
  readonly netWorkingCapital: Decimal | null;
  /** Borrowings and finance leases (D-153). */
  readonly debt: Decimal | null;
  /** With term deposits and short-term investments (D-098). */
  readonly cash: Decimal | null;
  /** Minority interests and redeemable preferred shares, at book value (D-150). */
  readonly otherClaims: Decimal | null;
  /** Actual number of diluted shares. */
  readonly shares: Decimal | null;
  /** Last year's ratios as fractions, one per yearly assumption of the forecast. */
  readonly ratios: Readonly<Record<"ebitMargin" | "taxRate" | "depreciationToRevenue" | "capexToRevenue" | "netWorkingCapitalToRevenue", Decimal | null>>;
}

export function startingFigures(periods: readonly ReportedPeriod[], ratios: readonly RatioValue[] = computeRatios(periods)): StartingFigures | null {
  const latest = periods.at(-1);
  if (!latest) return null;
  const r = (metric: string) => ratios.find((x) => x.metric === metric && x.fiscalPeriodEnd === latest.periodEnd)?.value ?? null;
  const l = latest.lines;
  const year = /^FY\d{4}$/.test(latest.fiscalPeriod) ? latest.fiscalPeriod.slice(2) : latest.periodEnd.slice(0, 4);
  return {
    currency: latest.currency,
    baseYear: latest.fiscalPeriod,
    firstYear: `FY${Number(year) + 1}`,
    revenue: l.revenue ?? null,
    netWorkingCapital: r("net_working_capital"),
    debt: l.current_debt || l.long_term_debt ? (l.current_debt ?? toDecimal(0)).plus(l.long_term_debt ?? toDecimal(0)).plus(l.finance_leases ?? toDecimal(0)) : null,
    cash: liquidFunds(l),
    otherClaims: l.other_equity_claims ?? null,
    shares: l.diluted_shares ?? null,
    ratios: {
      ebitMargin: r("operating_margin"),
      taxRate: r("effective_tax_rate"),
      depreciationToRevenue: r("depreciation_to_revenue"),
      capexToRevenue: r("capex_to_revenue"),
      netWorkingCapitalToRevenue: r("nwc_to_revenue"),
    },
  };
}
