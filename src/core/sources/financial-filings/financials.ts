import { isCurrencyCode, plainDate, toDecimal, type Decimal, type PlainDate, type ReportedPeriod, type StandardLineCode } from "@/core/finance";
import type { FinancialsResponse } from "./client";

/**
 * Provider line codes Orion is sure of, mapped to its standard lines. Anything
 * else is left out rather than guessed (codes checked with the provider's line
 * definitions on 2026-12-19).
 */
export const FINANCIAL_FILINGS_LINE_CODES: Readonly<Record<string, StandardLineCode>> = {
  revenue: "revenue",
  cost_of_revenue: "cost_of_revenue",
  operating_income_loss: "operating_income",
  earnings_before_tax_including_unusual_items: "pretax_income",
  income_tax_expense_benefit: "income_tax",
  net_income_loss: "net_income",
  cash_from_operations: "operating_cash_flow",
  capital_expenditure_cf: "capital_expenditure",
  depreciation_amortization_total_cf: "depreciation_amortization",
  cash_and_equivalents: "cash",
  weighted_avg_diluted_shares_outstanding: "diluted_shares",
  // Balance sheet. Equity excludes non-controlling interests (total_common_equity, like SEC's StockholdersEquity);
  // borrowings are the provider's split of total_debt_bs, which leaves out lease liabilities like Orion's SEC lines.
  total_common_equity: "shareholders_equity",
  total_current_debt_bs: "current_debt",
  total_non_current_debt_bs: "long_term_debt",
  total_current_assets: "current_assets",
  total_current_liabilities: "current_liabilities",
  total_assets: "total_assets",
  total_liabilities: "total_liabilities",
};

export interface ProviderPeriods {
  /** Full years, oldest first, in the statements' currency. */
  readonly periods: ReportedPeriod[];
  /** Latest date any line used became public (point in time). */
  readonly knownAt: PlainDate | null;
  /** Lowest provider accuracy seen on a used line (0.823 for ASX "silver"). */
  readonly lowestAccuracy: number | null;
}

/**
 * Full-year periods from a financials response. Comparative statements are
 * skipped; a period whose statements use more than one currency is left out.
 * Capital expenditure is stored as a positive payment (Orion's convention),
 * whatever sign the provider uses.
 */
export function financialsToPeriods(body: FinancialsResponse): ProviderPeriods {
  const periods: ReportedPeriod[] = [];
  let knownAt: PlainDate | null = null;
  let lowest: number | null = null;
  for (const p of [...body.periods].filter((x) => x.fiscal_period === "FY").sort((a, b) => a.period_end_date.localeCompare(b.period_end_date))) {
    const lines: Partial<Record<StandardLineCode, Decimal>> = {};
    const currencies = new Set<string>();
    for (const s of p.statements) {
      if (s.is_comparative) continue;
      for (const item of s.line_items) {
        const code = FINANCIAL_FILINGS_LINE_CODES[item.code];
        if (!code || item.value === null || lines[code] !== undefined) continue;
        const currency = item.currency ?? s.currency?.code;
        if (code !== "diluted_shares" && currency) currencies.add(currency);
        const value = toDecimal(item.value);
        lines[code] = code === "capital_expenditure" ? value.abs() : value;
        if (item.available_at) {
          const day = plainDate(item.available_at.slice(0, 10));
          if (knownAt === null || day > knownAt) knownAt = day;
        }
        if (typeof item.trust_tier_accuracy === "number") lowest = lowest === null ? item.trust_tier_accuracy : Math.min(lowest, item.trust_tier_accuracy);
      }
    }
    const only = [...currencies][0];
    if (currencies.size !== 1 || !only || !isCurrencyCode(only) || Object.keys(lines).length === 0) continue;
    periods.push({ fiscalPeriod: `FY${p.fiscal_year}`, periodEnd: plainDate(p.period_end_date), periodLength: "annual", currency: only, lines });
  }
  return { periods, knownAt, lowestAccuracy: lowest };
}
