import type { FinancialStatementsRepository, StoredFinancialStatement } from "@/core/db/repositories/financial-statements";
import { computeRatios, mergeStatements, type AccountingStandard, type ComparablePeriod, type MetricValue, type RatioValue } from "@/core/finance";
import type { ComparisonDataSource } from "./build-comparison";

/**
 * Reads comparison figures from the financial-statements store (B6, #38) and
 * the finance library's ratios (#39). Annual statements only. When several
 * providers hold statements for a company, the one with the most annual
 * periods is used (ties: most recently retrieved), so figures from different
 * sources are never mixed within a company.
 */

const STANDARDS: Record<StoredFinancialStatement["accountingStandard"], AccountingStandard> = {
  us_gaap: "US GAAP",
  ifrs: "IFRS",
  other: "other",
  unknown: "unknown",
};

interface CompanyFigures {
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

export function statementsDataSource(repo: Pick<FinancialStatementsRepository, "listForSecurity">): ComparisonDataSource {
  const cache = new Map<string, Promise<CompanyFigures>>();
  const figures = (securityId: string) => {
    let f = cache.get(securityId);
    if (!f) {
      f = repo.listForSecurity(securityId, { periodLength: "annual" }).then(figuresFromStatements);
      cache.set(securityId, f);
    }
    return f;
  };
  return {
    async periods(securityId) {
      return (await figures(securityId)).periods;
    },
    async metrics(securityId, period) {
      const { ratios } = await figures(securityId);
      const values = new Map<string, MetricValue>();
      for (const r of ratios) {
        if (r.fiscalPeriodEnd !== period.periodEnd) continue;
        values.set(r.metric, r.value === null ? { value: null, reason: r.reason ?? "Not available" } : { value: r.value });
      }
      return values;
    },
  };
}
