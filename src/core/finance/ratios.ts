import type { CurrencyCode } from "./currency";
import { daysBetween, type PlainDate } from "./dates";
import { toDecimal, type Decimal } from "./decimal";
import { isDiscontinued } from "./business-profit";
import { ebitda as ebitdaOf, isImpairment } from "./ebitda";
import { isShortTermInvestment, liquidFunds } from "./liquid-funds";
import { capitalSpending as capitalSpendingOf, isOtherCapitalSpending } from "./cash-flow";
import type { PeriodLength, StandardLineCode } from "./statement-lines";

/**
 * Multi-year financial ratios from as-reported statements (roadmap B6, issue
 * #39). Pure and decimal only: an LLM never computes these. Every value says
 * which period it belongs to; a value that cannot be computed is null with the
 * reason, never zero and never guessed.
 *
 * Amounts are converted to whole currency units (value x unit), so money
 * metrics are in `currency` with unit 1.
 */

/** Structural shape of one statement; core/marketdata's FinancialStatement fits it. */
export interface StatementInput {
  readonly type: "income" | "balance_sheet" | "cash_flow";
  readonly fiscalPeriod: string;
  readonly periodEnd: PlainDate;
  readonly periodLength: PeriodLength;
  readonly currency: CurrencyCode;
  readonly unit: Decimal;
  readonly lineItems: readonly { readonly code: string | null; readonly label?: string; readonly value: Decimal }[];
}

/** One reporting period with all three statements' standard lines merged, in whole currency units. */
export interface ReportedPeriod {
  readonly fiscalPeriod: string;
  readonly periodEnd: PlainDate;
  readonly periodLength: PeriodLength;
  readonly currency: CurrencyCode;
  readonly lines: Readonly<Partial<Record<StandardLineCode, Decimal>>>;
  /** True when operating income was worked out from other reported lines (D-065), not reported. */
  readonly operatingIncomeWorkedOut?: boolean;
}

export class RatioInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RatioInputError";
  }
}

/**
 * Operating income for a report that does not print it (common under IFRS):
 * profit before tax + interest expense - interest income - gains outside
 * operations (D-065). Null unless all four are reported; a company with no
 * interest income or no such gains must say 0, so a missing line never passes
 * for a small one.
 */
export function workedOutOperatingIncome(lines: ReportedPeriod["lines"]): Decimal | null {
  const { pretax_income: pretax, interest_expense: expense, interest_income: income, investment_gains: gains } = lines;
  if (!pretax || !expense || !income || !gains) return null;
  return pretax.plus(expense).minus(income).minus(gains);
}

/**
 * Merges statements into one record per period (same period end and length),
 * oldest first. Share counts are in the statement's unit like every other line
 * (thousands of shares in a report in thousands). Fails loudly when the
 * statements of one period disagree on currency. Operating income is worked out
 * where the report does not print it and the lines for it are there. Payments
 * for software, mines and other lasting assets that were stored only as printed
 * are added up into other_capital_expenditure (D-095), unless a line carries
 * that code: then whoever copied the report has decided. Term deposits and
 * short-term investments are read the same way (D-098), and so are write-downs of assets (D-101)
 * and the profit of businesses sold (D-212).
 */
export function mergeStatements(statements: readonly StatementInput[]): ReportedPeriod[] {
  const byKey = new Map<string, { fiscalPeriod: string; periodEnd: PlainDate; periodLength: PeriodLength; currency: CurrencyCode; lines: Partial<Record<StandardLineCode, Decimal>> }>();
  const deposits = new Map<string, Decimal>();
  const sold = new Map<string, Decimal>();
  const writeDowns = new Map<string, { income?: Decimal; cash_flow?: Decimal }>();
  for (const s of statements) {
    const key = `${s.periodLength}:${s.periodEnd}`;
    const period = byKey.get(key) ?? { fiscalPeriod: s.fiscalPeriod, periodEnd: s.periodEnd, periodLength: s.periodLength, currency: s.currency, lines: {} };
    if (period.currency !== s.currency) throw new RatioInputError(`${s.fiscalPeriod}: statements in ${period.currency} and ${s.currency}.`);
    if (s.type !== "balance_sheet") period.fiscalPeriod = s.fiscalPeriod;
    const readsLabels = s.type === "cash_flow" && !s.lineItems.some((li) => li.code === "other_capital_expenditure");
    const readsDeposits = s.type === "balance_sheet" && !s.lineItems.some((li) => li.code === "short_term_investments");
    for (const li of s.lineItems) {
      if (li.code === null) {
        if (readsDeposits && li.label && isShortTermInvestment(li.label)) deposits.set(key, (deposits.get(key) ?? toDecimal(0)).plus(li.value.times(s.unit)));
        if (s.type !== "balance_sheet" && li.label && isImpairment(li.label)) {
          const seen = writeDowns.get(key) ?? {};
          writeDowns.set(key, { ...seen, [s.type]: (seen[s.type] ?? toDecimal(0)).plus(li.value.abs().times(s.unit)) });
        }
        if (s.type === "income" && li.label && isDiscontinued(li.label)) sold.set(key, (sold.get(key) ?? toDecimal(0)).plus(li.value.times(s.unit)));
        if (readsLabels && li.label && isOtherCapitalSpending(li.label)) {
          period.lines.other_capital_expenditure = (period.lines.other_capital_expenditure ?? toDecimal(0)).plus(li.value.abs().times(s.unit));
        }
        continue;
      }
      period.lines[li.code as StandardLineCode] = li.value.times(s.unit);
    }
    byKey.set(key, period);
  }
  for (const [key, amount] of deposits) {
    const { lines } = byKey.get(key)!;
    // More than current assets can hold beside the cash means part of it is not short-term, so none is counted.
    if (lines.short_term_investments || !lines.cash || !lines.current_assets || amount.isNegative() || lines.cash.plus(amount).greaterThan(lines.current_assets)) continue;
    lines.short_term_investments = amount;
  }
  for (const [key, seen] of writeDowns) {
    // Both statements can print the same write-down; the cash flow statement adds back all of it.
    const { lines } = byKey.get(key)!;
    lines.impairment ??= seen.cash_flow ?? seen.income;
  }
  for (const [key, amount] of sold) {
    // Counted only when it explains what lies between profit before tax less tax and net income: a label alone could be a line from a note.
    const { lines } = byKey.get(key)!;
    const { net_income: net, pretax_income: pretax, income_tax: tax } = lines;
    if (lines.discontinued_operations || !net || !pretax || !tax) continue;
    const gap = net.minus(pretax.minus(tax));
    if (gap.minus(amount).abs().lessThan(gap.abs())) lines.discontinued_operations = amount;
  }
  return [...byKey.values()].map((p): ReportedPeriod => {
    const ebit = p.lines.operating_income ? null : workedOutOperatingIncome(p.lines);
    return ebit ? { ...p, lines: { ...p.lines, operating_income: ebit }, operatingIncomeWorkedOut: true } : p;
  }).sort((a, b) => a.periodEnd.localeCompare(b.periodEnd) || a.periodLength.localeCompare(b.periodLength));
}

export type RatioMeasure = "ratio" | "money" | "multiple";

export interface RatioDefinition {
  readonly code: string;
  readonly label: string;
  readonly measure: RatioMeasure;
  /** Orion's standard definition, shown wherever the metric is shown. */
  readonly definition: string;
}

export interface RatioValue {
  readonly metric: string;
  readonly fiscalPeriod: string;
  readonly fiscalPeriodEnd: PlainDate;
  readonly periodLength: PeriodLength;
  readonly measure: RatioMeasure;
  /** Set for money metrics (whole units); null for ratios and multiples. */
  readonly currency: CurrencyCode | null;
  readonly value: Decimal | null;
  /** Why the value is null. */
  readonly reason: string | null;
}

type Outcome = Decimal | string;
interface Context {
  readonly current: ReportedPeriod;
  /** Same-length period ending about one year earlier, if reported. */
  readonly prior: ReportedPeriod | null;
}

const LINE_NAMES: Record<StandardLineCode, string> = {
  revenue: "Revenue",
  cost_of_revenue: "Cost of revenue",
  operating_income: "Operating income",
  impairment: "Write-downs of assets",
  interest_expense: "Interest expense",
  interest_income: "Interest income",
  investment_gains: "Gains and losses outside operations",
  pretax_income: "Profit before tax",
  income_tax: "Income tax",
  net_income: "Net income",
  discontinued_operations: "Businesses sold or being sold",
  diluted_shares: "Diluted shares",
  cash: "Cash",
  short_term_investments: "Term deposits and short-term investments",
  current_assets: "Current assets",
  total_assets: "Total assets",
  current_liabilities: "Current liabilities",
  current_debt: "Current borrowings",
  long_term_debt: "Non-current borrowings",
  finance_leases: "Finance leases",
  total_liabilities: "Total liabilities",
  shareholders_equity: "Shareholders' equity",
  other_equity_claims: "Minority interests and redeemable preferred shares",
  operating_cash_flow: "Operating cash flow",
  depreciation_amortization: "Depreciation and amortisation",
  capital_expenditure: "Capital expenditure",
  other_capital_expenditure: "Spending on software, development and mines",
  dividends_paid: "Dividends paid",
};

class Missing extends Error {}

function line(p: ReportedPeriod, code: StandardLineCode): Decimal {
  const v = p.lines[code];
  if (v === undefined) throw new Missing(`${LINE_NAMES[code]} not reported for ${p.fiscalPeriod}.`);
  return v;
}

function divide(numerator: Decimal, denominator: Decimal, what: string): Outcome {
  if (denominator.isZero()) return `${what} is zero.`;
  return numerator.dividedBy(denominator);
}

function needPrior(c: Context): ReportedPeriod {
  if (!c.prior) throw new Missing(`No prior-year ${c.current.periodLength === "annual" ? "annual" : c.current.periodLength.replace("_", " ")} report before ${c.current.fiscalPeriod}.`);
  return c.prior;
}

/**
 * Borrowings: current plus non-current; one may be missing (a company with no current debt), not both. Finance
 * leases count too (D-153): their cost is in interest and depreciation, so EBITDA and free cash flow leave it out.
 */
function debt(p: ReportedPeriod): Decimal {
  const current = p.lines.current_debt;
  const longTerm = p.lines.long_term_debt;
  if (current === undefined && longTerm === undefined) throw new Missing(`Borrowings not reported for ${p.fiscalPeriod}.`);
  return (current ?? toDecimal(0)).plus(longTerm ?? toDecimal(0)).plus(p.lines.finance_leases ?? toDecimal(0));
}

function rawTaxRate(p: ReportedPeriod): Outcome {
  const pretax = line(p, "pretax_income");
  if (!pretax.greaterThan(0)) return `Profit before tax is not positive in ${p.fiscalPeriod}, so the tax rate is not meaningful.`;
  return line(p, "income_tax").dividedBy(pretax);
}

/** The rate to show and to start a forecast from. A credit on a profit, or tax above the whole profit, comes from one-offs and says nothing about next year. */
function taxRate(p: ReportedPeriod): Outcome {
  const rate = rawTaxRate(p);
  if (typeof rate === "string") return rate;
  if (rate.isNegative()) return `Tax was a credit in ${p.fiscalPeriod} although the company made a profit, so the tax rate is not meaningful.`;
  if (rate.greaterThan(1)) return `Tax was more than the whole profit before tax in ${p.fiscalPeriod}, so the tax rate is not meaningful.`;
  return rate;
}

/** Operating income after tax. A loss before tax gives no tax rate, so that year counts the tax charged and no tax benefit (D-104). */
function nopat(p: ReportedPeriod): Outcome {
  const rate = rawTaxRate(p);
  if (typeof rate === "string") {
    const tax = line(p, "income_tax");
    return line(p, "operating_income").minus(tax.greaterThan(0) ? tax : toDecimal(0));
  }
  const bounded = rate.isNegative() ? toDecimal(0) : rate.greaterThan(1) ? toDecimal(1) : rate;
  return line(p, "operating_income").times(toDecimal(1).minus(bounded));
}

/** Cash plus term deposits and short-term investments (D-098). */
function liquid(p: ReportedPeriod): Decimal {
  line(p, "cash");
  return liquidFunds(p.lines)!;
}

function investedCapital(p: ReportedPeriod): Decimal {
  return line(p, "shareholders_equity").plus(debt(p)).minus(liquid(p));
}

function average(a: Decimal, b: Decimal): Decimal {
  return a.plus(b).dividedBy(2);
}

function netWorkingCapital(p: ReportedPeriod): Decimal {
  const operatingAssets = line(p, "current_assets").minus(liquid(p));
  const operatingLiabilities = line(p, "current_liabilities").minus(p.lines.current_debt ?? toDecimal(0));
  return operatingAssets.minus(operatingLiabilities);
}

const capitalSpending = (p: ReportedPeriod): Decimal => {
  line(p, "capital_expenditure");
  const spending = capitalSpendingOf(p.lines);
  if (spending === null) throw new Missing(`Capital expenditure in ${p.fiscalPeriod} is negative; it is stored as a positive payment.`);
  return spending;
};
const freeCashFlow = (p: ReportedPeriod): Decimal => line(p, "operating_cash_flow").minus(capitalSpending(p));
const ebitda = (p: ReportedPeriod): Decimal => {
  line(p, "operating_income");
  line(p, "depreciation_amortization");
  return ebitdaOf(p.lines)!;
};

const RATIOS: readonly (RatioDefinition & { readonly compute: (c: Context) => Outcome })[] = [
  { code: "revenue_growth", label: "Revenue growth", measure: "ratio", definition: "Revenue / prior-year revenue - 1.", compute: (c) => {
    const prior = line(needPrior(c), "revenue");
    const r = divide(line(c.current, "revenue"), prior, "Prior-year revenue");
    return typeof r === "string" ? r : r.minus(1);
  } },
  { code: "gross_margin", label: "Gross margin", measure: "ratio", definition: "(Revenue - cost of revenue) / revenue.", compute: ({ current: p }) =>
    divide(line(p, "revenue").minus(line(p, "cost_of_revenue")), line(p, "revenue"), "Revenue") },
  { code: "operating_margin", label: "Operating (EBIT) margin", measure: "ratio", definition: "Operating income / revenue. Where the report prints no operating income, it is profit before tax + interest expense - interest income - gains outside operations.", compute: ({ current: p }) =>
    divide(line(p, "operating_income"), line(p, "revenue"), "Revenue") },
  { code: "net_margin", label: "Net margin", measure: "ratio", definition: "Net income attributable to shareholders / revenue.", compute: ({ current: p }) =>
    divide(line(p, "net_income"), line(p, "revenue"), "Revenue") },
  { code: "effective_tax_rate", label: "Effective tax rate", measure: "ratio", definition: "Income tax expense / profit before tax (only when profit before tax is positive and the tax is between nothing and all of it).", compute: ({ current: p }) => taxRate(p) },
  { code: "ebitda", label: "EBITDA", measure: "money", definition: "Operating income + depreciation, amortisation and write-downs of assets.", compute: ({ current: p }) => ebitda(p) },
  { code: "free_cash_flow", label: "Free cash flow", measure: "money", definition: "Operating cash flow - capital expenditure, including payments for software, capitalised development and mines.", compute: ({ current: p }) => freeCashFlow(p) },
  { code: "fcf_margin", label: "Free cash flow margin", measure: "ratio", definition: "Free cash flow / revenue.", compute: ({ current: p }) =>
    divide(freeCashFlow(p), line(p, "revenue"), "Revenue") },
  { code: "fcf_conversion", label: "Cash conversion", measure: "ratio", definition: "Free cash flow / net income (only when net income is positive).", compute: ({ current: p }) => {
    const ni = line(p, "net_income");
    return ni.greaterThan(0) ? freeCashFlow(p).dividedBy(ni) : `Net income is not positive in ${p.fiscalPeriod}.`;
  } },
  { code: "capex_to_revenue", label: "Capex to revenue", measure: "ratio", definition: "Capital expenditure, including payments for software, capitalised development and mines / revenue.", compute: ({ current: p }) =>
    divide(capitalSpending(p), line(p, "revenue"), "Revenue") },
  { code: "depreciation_to_revenue", label: "D&A to revenue", measure: "ratio", definition: "Depreciation and amortisation / revenue.", compute: ({ current: p }) =>
    divide(line(p, "depreciation_amortization"), line(p, "revenue"), "Revenue") },
  { code: "net_working_capital", label: "Net working capital", measure: "money", definition: "(Current assets - cash, term deposits and short-term investments) - (current liabilities - current borrowings).", compute: ({ current: p }) => netWorkingCapital(p) },
  { code: "nwc_to_revenue", label: "Working capital to revenue", measure: "ratio", definition: "Net working capital / revenue.", compute: ({ current: p }) =>
    divide(netWorkingCapital(p), line(p, "revenue"), "Revenue") },
  { code: "return_on_equity", label: "Return on equity", measure: "ratio", definition: "Net income / average shareholders' equity (opening and closing).", compute: (c) => {
    const avg = average(line(needPrior(c), "shareholders_equity"), line(c.current, "shareholders_equity"));
    return avg.greaterThan(0) ? line(c.current, "net_income").dividedBy(avg) : "Average equity is not positive.";
  } },
  { code: "roic", label: "Return on invested capital", measure: "ratio", definition: "Operating income x (1 - effective tax rate, kept between 0% and 100%) / average invested capital. A year with a loss before tax takes off the tax charged, if any, and counts no tax benefit. Invested capital = equity + borrowings - cash, term deposits and short-term investments.", compute: (c) => {
    const n = nopat(c.current);
    if (typeof n === "string") return n;
    const avg = average(investedCapital(needPrior(c)), investedCapital(c.current));
    return avg.greaterThan(0) ? n.dividedBy(avg) : "Average invested capital is not positive.";
  } },
  { code: "net_debt", label: "Net debt", measure: "money", definition: "Current + non-current borrowings and finance leases - cash, term deposits and short-term investments (negative = net cash).", compute: ({ current: p }) => debt(p).minus(liquid(p)) },
  { code: "net_debt_to_ebitda", label: "Net debt / EBITDA", measure: "multiple", definition: "Net debt / EBITDA (only when EBITDA is positive).", compute: ({ current: p }) => {
    const e = ebitda(p);
    return e.greaterThan(0) ? debt(p).minus(liquid(p)).dividedBy(e) : `EBITDA is not positive in ${p.fiscalPeriod}.`;
  } },
  { code: "debt_to_equity", label: "Debt to equity", measure: "ratio", definition: "Borrowings and finance leases / shareholders' equity (only when equity is positive).", compute: ({ current: p }) => {
    const eq = line(p, "shareholders_equity");
    return eq.greaterThan(0) ? debt(p).dividedBy(eq) : `Shareholders' equity is not positive in ${p.fiscalPeriod}.`;
  } },
  { code: "interest_cover", label: "Interest cover", measure: "multiple", definition: "Operating income / interest expense. For US companies that give no interest expense, the interest they paid in cash.", compute: ({ current: p }) =>
    divide(line(p, "operating_income"), line(p, "interest_expense"), "Interest expense") },
  { code: "current_ratio", label: "Current ratio", measure: "multiple", definition: "Current assets / current liabilities.", compute: ({ current: p }) =>
    divide(line(p, "current_assets"), line(p, "current_liabilities"), "Current liabilities") },
  { code: "payout_ratio", label: "Payout ratio", measure: "ratio", definition: "Dividends paid / net income (only when net income is positive).", compute: ({ current: p }) => {
    const ni = line(p, "net_income");
    return ni.greaterThan(0) ? line(p, "dividends_paid").dividedBy(ni) : `Net income is not positive in ${p.fiscalPeriod}.`;
  } },
];

export const RATIO_DEFINITIONS: readonly RatioDefinition[] = RATIOS.map(({ code, label, measure, definition }) => ({ code, label, measure, definition }));

/** The prior report of the same length whose end falls 11 to 13 months before this one's. */
function findPrior(periods: readonly ReportedPeriod[], current: ReportedPeriod): ReportedPeriod | null {
  const candidates = periods.filter((p) => p.periodLength === current.periodLength && p !== current);
  for (const p of candidates) {
    const days = daysBetween(p.periodEnd, current.periodEnd);
    if (days >= 335 && days <= 395) return p;
  }
  return null;
}

/** Every ratio for every period, oldest period first, in RATIO_DEFINITIONS order within a period. */
export function computeRatios(periods: readonly ReportedPeriod[]): RatioValue[] {
  const values: RatioValue[] = [];
  for (const current of periods) {
    const context = { current, prior: findPrior(periods, current) };
    for (const ratio of RATIOS) {
      let outcome: Outcome;
      try {
        outcome = ratio.compute(context);
      } catch (error) {
        if (!(error instanceof Missing)) throw error;
        outcome = error.message;
      }
      values.push({
        metric: ratio.code,
        fiscalPeriod: current.fiscalPeriod,
        fiscalPeriodEnd: current.periodEnd,
        periodLength: current.periodLength,
        measure: ratio.measure,
        currency: ratio.measure === "money" ? current.currency : null,
        value: typeof outcome === "string" ? null : outcome,
        reason: typeof outcome === "string" ? outcome : null,
      });
    }
  }
  return values;
}

/** Invested capital counts as at least this share of the year's revenue in a score: below it, a small change in capital moves the return without limit (D-146). */
export const LEAST_CAPITAL_TO_REVENUE = "0.1";
/** A year's return counts in a score as no more than this, up or down: far past every anchor already (D-146). */
export const RETURN_ON_CAPITAL_BOUND = "0.5";

/**
 * A year's return on invested capital for the quality score. A business that needs almost no capital, or runs on its
 * customers' money, has a capital near or below zero, where the plain ratio is missing or meaningless.
 */
export function returnOnCapitalForScore(periods: readonly ReportedPeriod[], current: ReportedPeriod): { readonly value: Decimal; readonly adjusted: boolean } | null {
  const context = { current, prior: findPrior(periods, current) };
  try {
    const n = nopat(current);
    if (typeof n === "string") return null;
    const capital = average(investedCapital(needPrior(context)), investedCapital(current));
    const least = (current.lines.revenue ?? toDecimal(0)).times(LEAST_CAPITAL_TO_REVENUE);
    const counted = capital.greaterThan(least) ? capital : least;
    if (!counted.greaterThan(0)) return null;
    const plain = n.dividedBy(counted);
    const bound = toDecimal(RETURN_ON_CAPITAL_BOUND);
    const value = plain.greaterThan(bound) ? bound : plain.lessThan(bound.negated()) ? bound.negated() : plain;
    return { value, adjusted: !counted.equals(capital) || !value.equals(plain) };
  } catch (error) {
    if (error instanceof Missing) return null;
    throw error;
  }
}

/** Compound annual growth rate: (end / start)^(1 / years) - 1. Needs positive start and end values. */
export function cagr(start: Decimal, end: Decimal, years: Decimal): Decimal {
  if (!start.greaterThan(0) || !end.greaterThan(0)) throw new RatioInputError("Growth rates need positive start and end values.");
  if (!years.greaterThan(0)) throw new RatioInputError("Years must be above zero.");
  return end.dividedBy(start).pow(toDecimal(1).dividedBy(years)).minus(1);
}
