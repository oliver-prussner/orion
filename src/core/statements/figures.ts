import type { StoredFinancialStatement } from "@/core/db/repositories/financial-statements";
import { computeRatios, mergeStatements, type AccountingStandard, type ComparablePeriod, type RatioValue, type StatementInput } from "@/core/finance";

/**
 * A company's annual figures and ratios from the financial-statements store
 * (B6, #38; ratios #39). When several providers hold statements for a company,
 * the one with the most annual periods is used (ties: most recently
 * retrieved). Another provider only fills lines that one leaves out of a year
 * it has (D-083). Read by scores, valuations, theses, Comparisons and Discovery.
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

type Sourced = StatementInput & { readonly provider: string; readonly retrievedAt: Date };

/** Statements of the single provider used for a company. */
export function chooseProvider<T extends Sourced>(statements: readonly T[]): T[] {
  const byProvider = new Map<string, T[]>();
  for (const s of statements) byProvider.set(s.provider, [...(byProvider.get(s.provider) ?? []), s]);
  let best: T[] = [];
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

/**
 * The statements to work a company's figures out from (D-083): those of the
 * chosen provider, plus the standard lines it leaves out of a year, taken from
 * another provider's statement for the same year end, length and currency. SEC's
 * data often has no borrowings line where the annual report itself does. A
 * figure the chosen provider gives is never replaced, and no year is added.
 */
export function companyStatements<T extends Sourced>(statements: readonly T[]): T[] {
  const chosen = chooseProvider(statements);
  const provider = chosen[0]?.provider;
  const yearOf = (s: Sourced) => `${s.periodLength} ${s.periodEnd} ${s.currency}`;
  const have = new Map<string, Set<string>>();
  const note = (s: Sourced) => {
    const codes = have.get(yearOf(s)) ?? new Set<string>();
    have.set(yearOf(s), codes);
    for (const l of s.lineItems) if (l.code !== null) codes.add(l.code);
  };
  chosen.forEach(note);
  // The newest first, so a line two others give comes from the later one.
  const others = statements.filter((s) => s.provider !== provider && have.has(yearOf(s))).sort((a, b) => b.retrievedAt.getTime() - a.retrievedAt.getTime());
  const filled = others.flatMap((s) => {
    const known = have.get(yearOf(s))!;
    // Some US filers print one capital expenditure line that already includes software, so another provider's software line could count it twice. The same goes for a cash line that already includes deposits.
    const lineItems = s.lineItems.filter((l) => l.code !== null && !known.has(l.code) && !(l.code === "other_capital_expenditure" && known.has("capital_expenditure")) && !(l.code === "short_term_investments" && known.has("cash")));
    if (lineItems.length === 0) return [];
    const extra = { ...s, lineItems };
    note(extra);
    return [extra];
  });
  return [...chosen, ...filled];
}

export function figuresFromStatements(statements: readonly StoredFinancialStatement[]): CompanyFigures {
  const chosen = chooseProvider(statements.filter((s) => s.periodLength === "annual"));
  const used = companyStatements(statements.filter((s) => s.periodLength === "annual"));
  const merged = mergeStatements(used);
  const standardByEnd = new Map<string, AccountingStandard>();
  for (const s of chosen) {
    // The income statement's standard wins; any statement's will do if that is missing.
    if (s.type === "income" || !standardByEnd.has(s.periodEnd)) standardByEnd.set(s.periodEnd, STANDARDS[s.accountingStandard]);
  }
  const retrieved = chosen.length > 0 ? new Date(Math.max(...chosen.map((s) => s.retrievedAt.getTime()))).toISOString().slice(0, 10) : "";
  const fillers = [...new Set(used.slice(chosen.length).map((s) => s.provider))];
  const source = chosen.length > 0 ? `${chosen[0]!.provider}, retrieved ${retrieved}${fillers.length > 0 ? `; missing lines from ${fillers.join(", ")}` : ""}` : undefined;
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

