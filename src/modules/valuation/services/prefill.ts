import { computeRatios, mergeStatements, SCENARIO_NAMES, toDecimal, type Decimal, type StatementInput } from "@/core/finance";
import { startingFigures } from "@/core/valuation/starting-figures";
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
  const ratios = computeRatios(periods);
  const start = startingFigures(periods, ratios);
  if (!start) return null;

  const values: FormValues = { currency: start.currency, unit: "1000000", years: "5", firstYear: start.firstYear };
  if (start.revenue) values.baseRevenue = millions(start.revenue);
  if (start.netWorkingCapital) values.baseNetWorkingCapital = millions(start.netWorkingCapital);
  if (start.debt) values.debt = millions(start.debt);
  if (start.cash) values.cash = millions(start.cash);
  if (start.otherClaims) values.otherClaims = millions(start.otherClaims);
  if (start.shares) values.sharesOutstanding = start.shares.toString();

  // Last year's ratios as a visible starting point for every scenario; ollie changes them.
  const { ebitMargin: margin, taxRate: tax, depreciationToRevenue: da, capexToRevenue: capex, netWorkingCapitalToRevenue: nwc } = start.ratios;
  for (const s of SCENARIO_NAMES) {
    for (const [key, v] of Object.entries({ margin, tax, da, capex, nwc })) if (v) values[`${s}.${key}`] = pct(v);
  }

  const sources = annual
    .filter((s) => s.periodEnd === periods.at(-1)!.periodEnd)
    .map((s) => ({ type: s.type, fiscalPeriod: s.fiscalPeriod, periodEnd: s.periodEnd, provider: s.provider ?? null, retrievedAt: s.retrievedAt?.toISOString() ?? null }));
  return {
    values,
    snapshot: { statements: sources, baseYear: start.baseYear, note: "Base-year figures and starting ratios from stored statements; forecasts entered by ollie." },
    history: ratios.filter((x) => HISTORY_METRICS.includes(x.metric)).map((x) => ({ fiscalPeriod: x.fiscalPeriod, metric: x.metric, value: x.value ? pct(x.value) : null })),
  };
}
