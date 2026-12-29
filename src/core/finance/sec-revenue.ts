import type { Decimal } from "./decimal";

/**
 * Total revenue from the tags US companies file (D-078). Many file two for the
 * same year: "Revenues", the total, and contract revenue, which leaves out
 * rent, interest and trading gains. Checked against operating income plus
 * total costs for 2023 to 2025: where contract revenue was the lower, Revenues
 * was the total 167 times and contract revenue 7 times, of 207. Where contract
 * revenue was over 25% above Revenues, it was the total 8 times and Revenues 3
 * times, of 16: there Revenues is usually one part of the business.
 */
export const SEC_REVENUE_TAGS = [
  "Revenues",
  "RevenueFromContractWithCustomerExcludingAssessedTax",
  // The only revenue tag of about 315 companies a year; includes sales tax collected for the government.
  "RevenueFromContractWithCustomerIncludingAssessedTax",
] as const;

const PART_ONLY = "1.25";

/** The tag that holds the company's total for a year, from those with a value; null when none has one. */
export function totalRevenueTag(value: (tag: string) => Decimal | undefined): string | null {
  const [total, ...contract] = SEC_REVENUE_TAGS;
  const best = contract.find((tag) => value(tag) !== undefined);
  const revenues = value(total);
  if (revenues === undefined) return best ?? null;
  return best && value(best)!.greaterThan(revenues.times(PART_ONLY)) ? best : total;
}
