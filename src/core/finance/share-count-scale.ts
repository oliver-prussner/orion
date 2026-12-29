import { toDecimal, type Decimal } from "./decimal";

/** Marks a share count a company filed in thousands or millions and Orion wrote out in full (D-149). */
export const SCALED_SHARE_LABEL = "Diluted weighted average shares (filed in thousands or millions, written out in full by Orion)";

/** Counts above this are not corrected: in thousands they would be more shares than any US company has. */
const MAX_FILED = "20000000";
/** Earnings per share are rounded to a cent, so small ones match only roughly. A thousandfold gap is far outside this. */
const LOW = "0.5";
const HIGH = "2";

/**
 * How many times too small a filed share count is: 1,000 or 1,000,000, or 1
 * when it is right or cannot be told. Some US companies, McDonald's among
 * them, give SEC the count as it stands in a table headed "in thousands" or
 * "in millions". Profit divided by earnings per share gives the true count.
 */
export function shareCountScale(shares: Decimal, netIncome: Decimal | undefined, earningsPerShare: Decimal | undefined): 1 | 1000 | 1000000 {
  if (!shares.greaterThan(0) || shares.greaterThan(MAX_FILED) || !netIncome || !earningsPerShare || netIncome.isZero() || earningsPerShare.isZero()) return 1;
  const times = netIncome.dividedBy(earningsPerShare).dividedBy(shares);
  for (const scale of [1000, 1000000] as const) {
    const off = times.dividedBy(toDecimal(scale));
    if (off.greaterThan(LOW) && off.lessThan(HIGH)) return scale;
  }
  return 1;
}
