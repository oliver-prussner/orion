import type { ClassifiedRow } from "@/core/finance";
import { grouped } from "./exposure-table";
import { TargetBar } from "./target-bar";

/** Share of value per category, with a mark at its target and the gap in words (issue #240). */
export function ClassifiedList({ label, rows }: { label: string; rows: readonly ClassifiedRow[] }) {
  return (
    <ul aria-label={label} className="card flex flex-col gap-4 p-4">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="flex items-baseline gap-3 text-[0.9375rem]">
            <span className="min-w-0 flex-1 font-semibold">{r.key}</span>
            {r.target && r.gap && (
              <span className="text-right text-[0.84375rem] text-muted">
                {gapText(r)} {grouped(r.target.times(100), 0)}% target
              </span>
            )}
            <span className="w-14 text-right figure font-mono font-medium tabular-nums">{grouped(r.weight.times(100), 1)}%</span>
          </div>
          <TargetBar share={r.weight.toNumber()} target={r.target?.toNumber()} />
        </li>
      ))}
    </ul>
  );
}

function gapText(r: ClassifiedRow): string {
  const points = grouped(r.gap!.abs().times(100), 1);
  if (points === "0.0") return "on its";
  return `${points} ${r.gap!.isNegative() ? "under" : "over"} its`;
}
