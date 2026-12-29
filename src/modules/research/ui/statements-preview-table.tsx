import type { PreviewRow } from "../services/statements-preview";
import { PhoneTable } from "@/lib/ui/phone-table";
import { fullDate } from "./reading";

const LINES = [
  ["revenue", "Revenue"],
  ["netIncome", "Net income"],
  ["totalAssets", "Total assets"],
  ["equity", "Shareholders' equity"],
  ["operatingCashFlow", "Operating cash flow"],
] as const;

/** Key figures, one column per period as the annual report prints them, to compare before importing. */
export function PreviewTable({ rows, unitNote }: { rows: readonly PreviewRow[]; unitNote: string }) {
  return (
    // w-0 with min-w-full: the table never makes the card around it wider than the screen.
    <div className="w-0 min-w-full">
      <p className="mb-2 text-sm text-muted">Compare these with the report ({unitNote}).</p>
      <PhoneTable
        label="Key figures to compare with the report"
        columns={[
          "Key figure",
          ...rows.map((r) => (
            <span key={r.periodEnd} className="block leading-tight">
              {r.period} <span className="block text-xs font-normal">to {fullDate(r.periodEnd)}</span>
            </span>
          )),
        ]}
        rows={LINES.map(([key, label]) => ({ id: key, cells: [label, ...rows.map((r) => r[key] || "none")] }))}
      />
    </div>
  );
}
