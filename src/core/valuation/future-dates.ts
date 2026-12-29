/**
 * A valuation cannot rest on a price, or reflect a day, that has not happened.
 * A saved version never changes, so a mistyped date would otherwise stop the
 * scores that read its price until that date came. Says what to fix, or null.
 */
export function futureDateProblem(dates: { readonly asOf?: string | null; readonly priceDate?: string | null }, today: string): string | null {
  if (dates.priceDate && dates.priceDate > today) return `The price date, ${dates.priceDate}, is in the future. Use the day the price is from.`;
  if (dates.asOf && dates.asOf > today) return `The valuation date, ${dates.asOf}, is in the future. Use today or an earlier day.`;
  return null;
}
