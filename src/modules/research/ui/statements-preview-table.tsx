import type { PreviewRow } from "../services/statements-preview";

/** Key figures per period, to compare with the annual report before importing. */
export function PreviewTable({
  rows,
  unitNote,
}: {
  rows: readonly PreviewRow[];
  unitNote: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="mb-1 text-left text-muted">
          Key figures to compare with the report ({unitNote})
        </caption>
        <thead className="text-muted">
          <tr>
            <th className="py-1 pr-3 font-normal">Period</th>
            <th className="py-1 pr-3 text-right font-normal">Revenue</th>
            <th className="py-1 pr-3 text-right font-normal">Net income</th>
            <th className="py-1 pr-3 text-right font-normal">Total assets</th>
            <th className="py-1 pr-3 text-right font-normal">
              Shareholders&apos; equity
            </th>
            <th className="py-1 text-right font-normal">Operating cash flow</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.periodEnd} className="border-t border-border">
              <th scope="row" className="py-1 pr-3 font-normal">
                {r.period}{" "}
                <span className="text-muted">(to {r.periodEnd})</span>
              </th>
              <td className="py-1 pr-3 text-right tabular-nums">
                {r.revenue || "–"}
              </td>
              <td className="py-1 pr-3 text-right tabular-nums">
                {r.netIncome || "–"}
              </td>
              <td className="py-1 pr-3 text-right tabular-nums">
                {r.totalAssets || "–"}
              </td>
              <td className="py-1 pr-3 text-right tabular-nums">
                {r.equity || "–"}
              </td>
              <td className="py-1 text-right tabular-nums">
                {r.operatingCashFlow || "–"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
