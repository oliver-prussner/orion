import type { Decimal } from "./decimal";
import type { StandardLineCode } from "./statement-lines";

type Lines = Readonly<Partial<Record<StandardLineCode, Decimal>>>;

/**
 * EBITDA: operating income with depreciation, amortisation and write-downs of
 * assets (impairments, D-101) added back, since none of them is paid in cash.
 * The one definition for the whole platform. Null without operating income and
 * depreciation.
 */
export function ebitda(lines: Lines): Decimal | null {
  const { operating_income: ebit, depreciation_amortization: da, impairment } = lines;
  if (!ebit || !da) return null;
  const sum = ebit.plus(da);
  return impairment && !impairment.isNegative() ? sum.plus(impairment) : sum;
}

/**
 * Whether a line kept only as reported is a write-down of the company's own
 * assets, going by its printed label. Lines that mix it with something else
 * (restructuring, depreciation) are left out, and so are customers' unpaid
 * bills, which are an ordinary cost, stock, and stakes in other companies,
 * which are not in operating income.
 */
export function isImpairment(label: string): boolean {
  return /\bimpairments?\b/i.test(label) && !/restructur|deprecia|amorti[sz]|receivable|debtor|credit|loan|financial|associate|joint venture|equity|inventor|investment|reversal|tax|before|excluding/i.test(label);
}
