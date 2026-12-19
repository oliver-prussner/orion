import type { AllocationRow, Decimal } from "@/core/finance";

/** A share-of-value table: one row per key with its weight in percent. */
export function ExposureTable({ caption, rows, valueHeading }: { caption: string; rows: readonly AllocationRow[]; valueHeading?: string }) {
  return (
    <table className="w-full text-sm">
      <caption className="mb-1 text-left text-muted">{caption}</caption>
      {valueHeading && (
        <thead className="sr-only">
          <tr>
            <th scope="col">Name</th>
            <th scope="col">{valueHeading}</th>
            <th scope="col">Share</th>
          </tr>
        </thead>
      )}
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="border-b border-border">
            <th scope="row" className="py-1 pr-4 text-left font-normal">
              {r.key}
            </th>
            {valueHeading && <td className="py-1 pr-4 text-right tabular-nums">{grouped(r.value, 2)}</td>}
            <td className="py-1 text-right tabular-nums">{grouped(r.weight.times(100), 1)}%</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const MARKETS: Record<string, string> = { AU: "Australia", US: "United States" };
export const marketName = (country: string) => MARKETS[country] ?? country;
const TYPES: Record<string, string> = { stock: "Shares", etf: "ETFs" };
export const typeName = (type: string) => TYPES[type] ?? type;

export function Notice({ children }: { children: React.ReactNode }) {
  return <p className="mt-2 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted">{children}</p>;
}

/** Fixed decimal places with thousands separators, from the exact decimal (no float conversion). */
export function grouped(value: Decimal, places: number): string {
  const [whole, fraction] = value.toFixed(places).split(".");
  const sign = whole!.startsWith("-") ? "-" : "";
  const digits = whole!.replace("-", "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${digits}${fraction ? `.${fraction}` : ""}`;
}
