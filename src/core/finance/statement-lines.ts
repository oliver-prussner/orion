import { daysBetween, type PlainDate } from "./dates";

/**
 * Orion's standard financial statement lines (ARCHITECTURE §4 "standard metric
 * definitions", roadmap B6). Providers map their own labels and tags to these
 * codes; the as-reported label is always kept beside the code. Ratios (#39) and
 * valuations read only these codes, so a new provider needs a mapping, not new
 * maths.
 *
 * Sign conventions: values are stored as the company reports them in its
 * statement's natural direction. Expenses, capital expenditure and dividends
 * paid are positive amounts (money out); losses are negative.
 */
export type StandardStatement = "income" | "balance_sheet" | "cash_flow";
/** What a value measures: an amount of money, or a number of shares. */
export type LineMeasure = "money" | "shares";

export interface StandardLine {
  readonly code: string;
  readonly statement: StandardStatement;
  readonly label: string;
  readonly measure: LineMeasure;
  readonly definition: string;
}

export const STANDARD_LINES = [
  { code: "revenue", statement: "income", label: "Revenue", measure: "money", definition: "Revenue from customers, net of sales taxes collected." },
  { code: "cost_of_revenue", statement: "income", label: "Cost of revenue", measure: "money", definition: "Direct cost of goods and services sold (positive)." },
  { code: "operating_income", statement: "income", label: "Operating income (EBIT)", measure: "money", definition: "Profit from operations before interest and tax." },
  { code: "impairment", statement: "income", label: "Write-downs of assets (impairment)", measure: "money", definition: "Write-downs of the company's own goodwill, brands, software, plant or mines charged before operating profit (positive). Not customers' unpaid bills, stock, or stakes in other companies." },
  { code: "interest_expense", statement: "income", label: "Interest expense", measure: "money", definition: "Interest on borrowings (positive)." },
  { code: "interest_income", statement: "income", label: "Interest income", measure: "money", definition: "Interest earned on cash and deposits (positive); 0 when the report shows none." },
  { code: "investment_gains", statement: "income", label: "Gains and losses outside operations", measure: "money", definition: "Gains (positive) and losses (negative) included in profit before tax that do not come from running the business: fair value changes and disposals of investments or businesses, and shares of associates' profits; 0 when the report shows none." },
  { code: "pretax_income", statement: "income", label: "Profit before tax", measure: "money", definition: "Profit from continuing operations before income tax." },
  { code: "income_tax", statement: "income", label: "Income tax expense", measure: "money", definition: "Income tax expense (positive), or a benefit (negative)." },
  { code: "net_income", statement: "income", label: "Net income attributable to shareholders", measure: "money", definition: "Profit attributable to the parent's ordinary shareholders." },
  { code: "discontinued_operations", statement: "income", label: "Businesses sold or being sold", measure: "money", definition: "Profit (positive) or loss (negative) after tax of businesses the company has sold, closed or is selling, with the gain or loss on the sale. It is in net income but not in profit before tax." },
  { code: "diluted_shares", statement: "income", label: "Diluted weighted average shares", measure: "shares", definition: "Weighted average ordinary shares for the period, including dilution." },
  { code: "cash", statement: "balance_sheet", label: "Cash and cash equivalents", measure: "money", definition: "Cash and short-term deposits readily convertible to cash." },
  { code: "short_term_investments", statement: "balance_sheet", label: "Term deposits and short-term investments", measure: "money", definition: "Term deposits, marketable securities and other investments inside current assets that the company can turn into cash freely (positive). Not money already in the cash line, restricted money, or stakes in other companies." },
  { code: "current_assets", statement: "balance_sheet", label: "Total current assets", measure: "money", definition: "Assets expected to be realised within twelve months." },
  { code: "total_assets", statement: "balance_sheet", label: "Total assets", measure: "money", definition: "All assets at the period end." },
  { code: "current_liabilities", statement: "balance_sheet", label: "Total current liabilities", measure: "money", definition: "Liabilities due within twelve months." },
  { code: "current_debt", statement: "balance_sheet", label: "Current borrowings", measure: "money", definition: "Borrowings (including the current portion of long-term debt and commercial paper) due within twelve months." },
  { code: "long_term_debt", statement: "balance_sheet", label: "Non-current borrowings", measure: "money", definition: "Borrowings due after twelve months." },
  { code: "finance_leases", statement: "balance_sheet", label: "Finance leases", measure: "money", definition: "What a US company still owes on finance leases, which pay for an asset over most of its life much as a loan does. Counted with borrowings. Not operating leases, such as ordinary shop or office rent." },
  { code: "total_liabilities", statement: "balance_sheet", label: "Total liabilities", measure: "money", definition: "All liabilities at the period end." },
  { code: "shareholders_equity", statement: "balance_sheet", label: "Shareholders' equity", measure: "money", definition: "Equity attributable to the parent's shareholders." },
  { code: "other_equity_claims", statement: "balance_sheet", label: "Minority interests and redeemable preferred shares", measure: "money", definition: "Shares of the business held by others: outside owners of subsidiaries, and preferred shares shown between liabilities and equity. They rank beside or ahead of ordinary shareholders and are not in shareholders' equity." },
  { code: "operating_cash_flow", statement: "cash_flow", label: "Net cash from operating activities", measure: "money", definition: "Cash generated by operations after interest and tax paid as reported." },
  { code: "depreciation_amortization", statement: "cash_flow", label: "Depreciation and amortisation", measure: "money", definition: "Non-cash depreciation and amortisation charge (positive)." },
  { code: "capital_expenditure", statement: "cash_flow", label: "Capital expenditure", measure: "money", definition: "Payments for property, plant and equipment (positive)." },
  { code: "other_capital_expenditure", statement: "cash_flow", label: "Spending on software, development and mines", measure: "money", definition: "Payments for other lasting assets: intangible assets, software, capitalised development, mine properties and capitalised exploration (positive). Not businesses bought." },
  { code: "dividends_paid", statement: "cash_flow", label: "Dividends paid", measure: "money", definition: "Dividends paid to ordinary shareholders (positive)." },
] as const satisfies readonly StandardLine[];

export type StandardLineCode = (typeof STANDARD_LINES)[number]["code"];

const BY_CODE: ReadonlyMap<string, StandardLine> = new Map(STANDARD_LINES.map((l) => [l.code, l]));

export function standardLine(code: string): StandardLine | undefined {
  return BY_CODE.get(code);
}

export type PeriodLength = "annual" | "half_year" | "quarter";

export class PeriodLengthError extends Error {
  constructor(start: PlainDate, end: PlainDate) {
    super(`Reporting period ${start} to ${end} is not a recognisable year, half year or quarter.`);
    this.name = "PeriodLengthError";
  }
}

/**
 * Classifies a reporting period by its length. Companies with 52/53-week years
 * report 364 or 371 days, so the bands are generous; anything else fails loudly.
 */
export function periodLength(start: PlainDate, end: PlainDate): PeriodLength {
  const days = daysBetween(start, end) + 1;
  if (days >= 350 && days <= 380) return "annual";
  if (days >= 170 && days <= 200) return "half_year";
  if (days >= 80 && days <= 100) return "quarter";
  throw new PeriodLengthError(start, end);
}
