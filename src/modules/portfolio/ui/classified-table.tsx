import type { ClassifiedRow } from "@/core/finance";
import { grouped } from "./exposure-table";

/** Share of value per category with its target and the gap (issue #240). */
export function ClassifiedTable({ caption, rows }: { caption: string; rows: readonly ClassifiedRow[] }) {
  return (
    <table className="w-full text-sm">
      <caption className="mb-1 text-left text-muted">{caption}</caption>
      <thead className="text-muted">
        <tr>
          <th scope="col" className="py-1 pr-4 text-left font-normal">
            Category
          </th>
          <th scope="col" className="py-1 pr-4 text-right font-normal">
            Share
          </th>
          <th scope="col" className="py-1 pr-4 text-right font-normal">
            Target
          </th>
          <th scope="col" className="py-1 text-right font-normal">
            Gap
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="border-b border-border">
            <th scope="row" className="py-1 pr-4 text-left font-normal">
              {r.key}
            </th>
            <td className="py-1 pr-4 text-right tabular-nums">{grouped(r.weight.times(100), 1)}%</td>
            <td className="py-1 pr-4 text-right tabular-nums">{r.target ? `${grouped(r.target.times(100), 1)}%` : "–"}</td>
            <td className="py-1 text-right tabular-nums">
              {r.gap ? `${r.gap.isPositive() && !r.gap.isZero() ? "+" : ""}${grouped(r.gap.times(100), 1)} points ${r.gap.isZero() ? "" : r.gap.isPositive() ? "over" : "under"}`.trim() : "–"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
