import { computeRatios, mergeStatements, SCENARIO_NAMES, toDecimal, type Decimal, type StatementInput } from "@/core/finance";
import type { FormValues } from "./form-inputs";

/**
 * Starting values for a first valuation, drawn from the latest stored annual
 * statements (issue #45). Only the base year's reported figures are filled in;
 * forecasts are left as neutral placeholders that ollie must replace, because
 * Orion never invents assumptions. Amounts are in millions.
 */
export interface Prefill {
  readonly values: FormValues;
  /** What the figures came from, stored with the version as its data snapshot. */
  readonly snapshot: Record<string, unknown>;
  /** Historical ratios shown beside the form, newest last. */
  readonly history: { fiscalPeriod: string; metric: string; value: string | null }[];
}

const MILLION = toDecimal(1_000_000);
const millions = (d: Decimal) => d.dividedBy(MILLION).toDecimalPlaces(3).toString();
const pct = (d: Decimal) => d.times(100).toDecimalPlaces(1).toString();
const HISTORY_METRICS = ["revenue_growth", "operating_margin", "effective_tax_rate", "depreciation_to_revenue", "capex_to_revenue", "nwc_to_revenue", "roic"];

export function prefillFromStatements(statements: readonly (StatementInput & { provider?: string; retrievedAt?: Date })[]): Prefill | null {
  const annual = statements.filter((s) => s.periodLength === "annual");
  const periods = mergeStatements(annual);
  const latest = periods.at(-1);
  if (!latest) return null;
  const ratios = computeRatios(periods);
  const r = (metric: string) => ratios.find((x) => x.metric === metric && x.fiscalPeriodEnd === latest.periodEnd)?.value ?? null;
  const l = latest.lines;

  const values: FormValues = { currency: latest.currency, unit: "1000000", years: "5", firstYear: `FY${Number(latest.periodEnd.slice(0, 4)) + 1}` };
  if (/^FY\d{4}$/.test(latest.fiscalPeriod)) values.firstYear = `FY${Number(latest.fiscalPeriod.slice(2)) + 1}`;
  if (l.revenue) values.baseRevenue = millions(l.revenue);
  const nwc = r("net_working_capital");
  if (nwc) values.baseNetWorkingCapital = millions(nwc);
  if (l.current_debt || l.long_term_debt) values.debt = millions((l.current_debt ?? toDecimal(0)).plus(l.long_term_debt ?? toDecimal(0)));
  if (l.cash) values.cash = millions(l.cash);
  if (l.diluted_shares) values.sharesOutstanding = l.diluted_shares.toString();

  // Last year's ratios as a visible starting point for every scenario; ollie changes them.
  const starting: Record<string, Decimal | null> = {
    margin: r("operating_margin"),
    tax: r("effective_tax_rate"),
    da: r("depreciation_to_revenue"),
    capex: r("capex_to_revenue"),
    nwc: r("nwc_to_revenue"),
  };
  for (const s of SCENARIO_NAMES) {
    for (const [key, v] of Object.entries(starting)) if (v) values[`${s}.${key}`] = pct(v);
  }

  const sources = annual
    .filter((s) => s.periodEnd === latest.periodEnd)
    .map((s) => ({ type: s.type, fiscalPeriod: s.fiscalPeriod, periodEnd: s.periodEnd, provider: s.provider ?? null, retrievedAt: s.retrievedAt?.toISOString() ?? null }));
  return {
    values,
    snapshot: { statements: sources, baseYear: latest.fiscalPeriod, note: "Base-year figures and starting ratios from stored statements; forecasts entered by ollie." },
    history: ratios.filter((x) => HISTORY_METRICS.includes(x.metric)).map((x) => ({ fiscalPeriod: x.fiscalPeriod, metric: x.metric, value: x.value ? pct(x.value) : null })),
  };
}
