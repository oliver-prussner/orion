import type { ReactNode } from "react";

export interface FigureRow {
  readonly id: string;
  readonly head: ReactNode;
  readonly cells: readonly ReactNode[];
}

/** A table of figures. The first column stays put while the rest slides on a phone. */
export function FigureTable({ caption, columns, rows, highlight }: { caption: string; columns: readonly string[]; rows: readonly FigureRow[]; highlight?: { row: number; cell: number } }) {
  return (
    <div className="card overflow-hidden">
      <table className="w-full text-[0.84375rem] tabular-nums md:text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-muted">
          <tr>
            {columns.map((c, i) => (
              <th key={c} scope="col" className={`py-2.5 font-medium whitespace-nowrap ${i === 0 ? "sticky left-0 bg-card pr-2 pl-4 text-left" : "px-2 text-right last:pr-4 md:px-3"}`}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id} className="border-t border-border">
              <th scope="row" className="sticky left-0 bg-card py-2.5 pr-2 pl-4 text-left font-medium">
                {r.head}
              </th>
              {r.cells.map((c, j) => (
                <td key={j} className={`px-2 py-2.5 text-right md:px-3 whitespace-nowrap last:pr-4 ${highlight?.row === i && highlight.cell === j ? "bg-surface font-semibold" : ""}`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
