import { mergeStatements, type CurrencyCode, type Decimal, type PlainDate, type StatementInput } from "@/core/finance";

/** Metrics that valuation versions forecast and outcomes record (issue #97). */
export const OUTCOME_METRICS = ["revenue", "ebit", "free_cash_flow"] as const;
export type OutcomeMetric = (typeof OUTCOME_METRICS)[number];

export const OUTCOME_METRIC_LABELS: Record<OutcomeMetric, string> = { revenue: "Revenue", ebit: "EBIT", free_cash_flow: "Free cash flow" };

export interface ObservedOutcome {
  readonly fiscalPeriod: string;
  readonly periodEnd: PlainDate;
  readonly metric: OutcomeMetric;
  /** Whole currency units. */
  readonly value: Decimal;
  readonly currency: CurrencyCode;
  readonly sourceDetail: string;
}

/**
 * Reported annual results, measured the same way the DCF forecasts them:
 * revenue, EBIT (operating income) and free cash flow (operating cash flow less
 * capital expenditure). A metric is left out when its lines are not reported;
 * nothing is estimated.
 */
export function outcomesFromStatements(statements: readonly (StatementInput & { provider?: string; retrievedAt?: Date })[]): ObservedOutcome[] {
  const annual = statements.filter((s) => s.periodLength === "annual");
  const result: ObservedOutcome[] = [];
  for (const period of mergeStatements(annual)) {
    const sources = annual.filter((s) => s.periodEnd === period.periodEnd);
    const providers = [...new Set(sources.map((s) => s.provider).filter(Boolean))].join(", ") || "stored statements";
    const retrieved = sources
      .map((s) => s.retrievedAt?.toISOString().slice(0, 10))
      .filter(Boolean)
      .sort()
      .at(-1);
    const sourceDetail = `${providers} ${period.fiscalPeriod}${retrieved ? `, retrieved ${retrieved}` : ""}`.slice(0, 300);
    const l = period.lines;
    const values: [OutcomeMetric, Decimal | undefined][] = [
      ["revenue", l.revenue],
      ["ebit", l.operating_income],
      ["free_cash_flow", l.operating_cash_flow && l.capital_expenditure ? l.operating_cash_flow.minus(l.capital_expenditure) : undefined],
    ];
    for (const [metric, value] of values) {
      if (value !== undefined) result.push({ fiscalPeriod: period.fiscalPeriod, periodEnd: period.periodEnd, metric, value, currency: period.currency, sourceDetail });
    }
  }
  return result;
}
