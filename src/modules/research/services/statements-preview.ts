import { groupDigits } from "@/core/finance";
import type { FinancialStatement } from "@/core/marketdata/types";

/** One row of a statements preview: key figures of a period, in the file's units. */
export interface PreviewRow {
  period: string;
  periodEnd: string;
  revenue: string;
  netIncome: string;
  totalAssets: string;
  equity: string;
  operatingCashFlow: string;
}

/** Key figures per period, newest first, for comparing with the annual report before importing. */
export function preview(statements: readonly FinancialStatement[]): PreviewRow[] {
  const rows = new Map<string, PreviewRow>();
  for (const s of statements) {
    const row = rows.get(s.periodEnd) ?? { period: s.fiscalPeriod, periodEnd: s.periodEnd, revenue: "", netIncome: "", totalAssets: "", equity: "", operatingCashFlow: "" };
    const value = (code: string) => {
      const found = s.lineItems.find((l) => l.code === code)?.value;
      return found ? groupDigits(found, found.decimalPlaces()) : "";
    };
    if (s.type === "income") Object.assign(row, { revenue: value("revenue"), netIncome: value("net_income") });
    if (s.type === "balance_sheet") Object.assign(row, { totalAssets: value("total_assets"), equity: value("shareholders_equity") });
    if (s.type === "cash_flow") Object.assign(row, { operatingCashFlow: value("operating_cash_flow") });
    rows.set(s.periodEnd, row);
  }
  return [...rows.values()].sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));
}
