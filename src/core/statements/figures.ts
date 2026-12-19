import type { StoredFinancialStatement } from "@/core/db/repositories/financial-statements";
import { computeRatios, mergeStatements, type AccountingStandard, type ComparablePeriod, type RatioValue } from "@/core/finance";

/**
 * A company's annual figures and ratios from the financial-statements store
 * (B6, #38; ratios #39). When several providers hold statements for a company,
 * the one with the most annual periods is used (ties: most recently
 * retrieved), so figures from different sources are never mixed within a
 * company. Shared by Comparisons and Discovery.
 */

const STANDARDS: Record<StoredFinancialStatement["accountingStandard"], AccountingStandard> = {
  us_gaap: "US GAAP",
  ifrs: "IFRS",
  other: "other",
  unknown: "unknown",
};

export interface CompanyFigures {
  periods: ComparablePeriod[];
  ratios: RatioValue[];
}

/** Statements of the single provider used for a company. */
export function chooseProvider(statements: readonly StoredFinancialStatement[]): StoredFinancialStatement[] {
  const byProvider = new Map<string, StoredFinancialStatement[]>();
  for (const s of statements) byProvider.set(s.provider, [...(byProvider.get(s.provider) ?? []), s]);
  let best: StoredFinancialStatement[] = [];
  let bestPeriods = -1;
  let bestRetrieved = 0;
  for (const list of byProvider.values()) {
    const periods = new Set(list.map((s) => s.periodEnd)).size;
    const retrieved = Math.max(...list.map((s) => s.retrievedAt.getTime()));
    if (periods > bestPeriods || (periods === bestPeriods && retrieved > bestRetrieved)) {
      best = list;
      bestPeriods = periods;
      bestRetrieved = retrieved;
    }
  }
  return best;
}

export function figuresFromStatements(statements: readonly StoredFinancialStatement[]): CompanyFigures {
  const chosen = chooseProvider(statements.filter((s) => s.periodLength === "annual"));
  const merged = mergeStatements(chosen);
  const standardByEnd = new Map<string, AccountingStandard>();
  for (const s of chosen) {
    // The income statement's standard wins; any statement's will do if that is missing.
    if (s.type === "income" || !standardByEnd.has(s.periodEnd)) standardByEnd.set(s.periodEnd, STANDARDS[s.accountingStandard]);
  }
  const retrieved = chosen.length > 0 ? new Date(Math.max(...chosen.map((s) => s.retrievedAt.getTime()))).toISOString().slice(0, 10) : "";
  const source = chosen.length > 0 ? `${chosen[0]!.provider}, retrieved ${retrieved}` : undefined;
  const periods = merged.map((p) => ({
    periodEnd: p.periodEnd,
    months: 12,
    label: p.fiscalPeriod,
    standard: standardByEnd.get(p.periodEnd) ?? "unknown",
    currency: p.currency,
    ...(source ? { source } : {}),
  }));
  return { periods, ratios: computeRatios(merged) };
}

