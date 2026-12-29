import type { CurrencyCode } from "./currency";
import type { PlainDate } from "./dates";
import type { Decimal } from "./decimal";
import { freeCashFlow } from "./cash-flow";
import { mergeStatements, type ReportedPeriod, type StatementInput } from "./ratios";
import type { StandardLineCode } from "./statement-lines";

/**
 * Observed outcomes (roadmap C5, issue #97): the figures a company actually
 * reported for the metrics Orion forecasts, so forecasts can be checked later
 * without ever editing them. Pure and decimal only.
 */

/** The metrics a valuation version forecasts (valuation_forecasts.metric). */
export const OUTCOME_METRICS = ["revenue", "ebit", "free_cash_flow"] as const;
export type OutcomeMetric = (typeof OUTCOME_METRICS)[number];

export const OUTCOME_METRIC_DEFINITIONS: Record<OutcomeMetric, { label: string; definition: string }> = {
  revenue: { label: "Revenue", definition: "Revenue as reported (standard line revenue)." },
  ebit: { label: "EBIT", definition: "Operating income as reported (standard line operating_income), or worked out from profit before tax, interest and gains outside operations where the report prints none (D-065)." },
  free_cash_flow: {
    label: "Free cash flow",
    definition:
      "Net cash from operating activities less capital expenditure (software, capitalised development and mines included), as reported. A valuation's forecast is unlevered (before interest); the reported figure is after interest and tax paid, so compare with care.",
  },
};

const pick = (lines: ReportedPeriod["lines"], codes: readonly StandardLineCode[]): Record<string, string> => Object.fromEntries(codes.flatMap((c) => (lines[c] ? [[c, lines[c].toString()]] : [])));

export interface ObservedOutcome {
  readonly fiscalPeriod: string;
  readonly periodEnd: PlainDate;
  readonly metric: OutcomeMetric;
  /** Whole currency units. */
  readonly value: Decimal;
  readonly currency: CurrencyCode;
  /** The reported lines used, in whole units, so the figure can be checked. */
  readonly lines: Readonly<Record<string, string>>;
}

/**
 * Annual outcomes from as-reported statements, oldest period first. A metric is
 * left out when a line it needs was not reported; it is never estimated.
 */
export function outcomesFromStatements(statements: readonly StatementInput[]): ObservedOutcome[] {
  const out: ObservedOutcome[] = [];
  for (const p of mergeStatements(statements.filter((s) => s.periodLength === "annual"))) {
    const base = { fiscalPeriod: p.fiscalPeriod, periodEnd: p.periodEnd, currency: p.currency };
    const { revenue, operating_income: ebit, operating_cash_flow: ocf, capital_expenditure: capex, other_capital_expenditure: other } = p.lines;
    if (revenue) out.push({ ...base, metric: "revenue", value: revenue, lines: { revenue: revenue.toString() } });
    if (ebit) out.push({ ...base, metric: "ebit", value: ebit, lines: p.operatingIncomeWorkedOut ? pick(p.lines, ["pretax_income", "interest_expense", "interest_income", "investment_gains"]) : { operating_income: ebit.toString() } });
    const fcf = freeCashFlow(p.lines);
    if (ocf && capex && fcf) {
      out.push({
        ...base,
        metric: "free_cash_flow",
        value: fcf,
        lines: { operating_cash_flow: ocf.toString(), capital_expenditure: capex.toString(), ...(other ? { other_capital_expenditure: other.toString() } : {}) },
      });
    }
  }
  return out;
}
