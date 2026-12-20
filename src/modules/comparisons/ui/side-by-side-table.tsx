import Link from "next/link";
import type { Decimal } from "@/core/finance";
import type { SideBySideColumn } from "../services/side-by-side";

function percent(value: Decimal, places = 1): string {
  return `${value.times(100).toFixed(places)}%`;
}

function score(run: SideBySideColumn["quality"]): React.ReactNode {
  if (!run) return <span className="text-muted">Not scored</span>;
  if (run.total === null) return <span className="text-muted">Not enough evidence (grade {run.grade})</span>;
  return (
    <>
      <span className="font-medium">{run.total.toFixed(0)}</span>/100 <span className="text-xs text-muted">grade {run.grade}, {run.asOf}</span>
    </>
  );
}

/**
 * Up to five companies side by side: scores, valuation gap, risk rating,
 * dividends and upcoming catalysts, each from Orion's stored records.
 */
export function SideBySideTable({ companies, columns, today }: { companies: { securityId: string; label: string }[]; columns: Map<string, SideBySideColumn>; today: string }) {
  const rows: { label: string; render: (c: SideBySideColumn) => React.ReactNode }[] = [
    {
      label: "Last price",
      render: (c) => (c.price ? `${c.price.close.toFixed(2)} ${c.price.currency} (${c.price.date})` : <span className="text-muted">No price</span>),
    },
    { label: "Quality score", render: (c) => score(c.quality) },
    { label: "Opportunity score", render: (c) => score(c.opportunity) },
    {
      label: "Valuation gap",
      render: (c) =>
        c.valuationGap !== null && c.intrinsic ? (
          <>
            <span className={c.valuationGap.isNegative() ? "font-medium text-red-600 dark:text-red-400" : "font-medium"}>
              {c.valuationGap.isNegative() ? `${percent(c.valuationGap.negated())} above value` : `${percent(c.valuationGap)} below value`}
            </span>
            <span className="block text-xs text-muted">
              Base case {c.intrinsic.valuePerShare.toFixed(2)} {c.intrinsic.currency} (range {c.intrinsic.low.toFixed(2)} to {c.intrinsic.high.toFixed(2)}), valuation {c.intrinsic.asOf}
            </span>
          </>
        ) : (
          <span className="text-muted">{c.valuationNote}</span>
        ),
    },
    {
      label: "Buy-below price",
      render: (c) =>
        c.buyBelow ? (
          <>
            <span className="font-medium">
              {c.buyBelow.price.toFixed(2)} {c.buyBelow.currency}
            </span>
            {c.buyBelow.gap !== null && (
              <span className="block text-xs text-muted">{c.buyBelow.gap.isPositive() ? `Price ${percent(c.buyBelow.gap)} above: wait` : "Price at or below: a price to act at"}</span>
            )}
          </>
        ) : (
          <span className="text-muted">Needs a valuation with expected returns</span>
        ),
    },
    {
      label: "Risk rating (1 low to 5 high)",
      render: (c) =>
        c.risk ? (
          <>
            <span className="font-medium">{c.risk.rating.rating}</span>
            <span className="block text-xs text-muted">
              Volatility {percent(c.risk.volatility, 0)}, largest fall {percent(c.risk.largestFall, 0)} ({c.risk.from} to {c.risk.to})
            </span>
          </>
        ) : (
          <span className="text-muted">Needs about a month of prices</span>
        ),
    },
    {
      label: "Dividends, last 12 months",
      render: (c) =>
        c.trailingDividend === null ? (
          <span className="text-muted">No price</span>
        ) : c.trailingDividend.isZero() ? (
          <span className="text-muted">None recorded</span>
        ) : (
          <>
            {c.trailingDividend.toFixed(3)} {c.price?.currency} a share
            {c.dividendYield && <span className="block text-xs text-muted">Yield {percent(c.dividendYield, 2)}{c.latestFranking !== null ? `, latest ${c.latestFranking.toFixed(0)}% franked` : ""}</span>}
          </>
        ),
    },
    {
      label: "Upcoming catalysts",
      render: (c) =>
        c.nextCatalysts.length === 0 ? (
          <span className="text-muted">None entered</span>
        ) : (
          <ul className="flex flex-col gap-1">
            {c.nextCatalysts.map((e) => (
              <li key={e.id}>
                {e.eventDate} {e.title}
                {!e.confirmed && <span className="text-xs text-muted"> (expected)</span>}
              </li>
            ))}
          </ul>
        ),
    },
  ];

  return (
    <div>
      <h2 className="mb-2 text-lg font-semibold">Side by side</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Companies side by side</caption>
          <thead>
            <tr>
              <th className="py-1 pr-4 font-normal text-muted">
                <span className="sr-only">Measure</span>
              </th>
              {companies.map((c) => (
                <th key={c.securityId} scope="col" className="py-1 pr-4">
                  <Link href={`/research/security/${c.securityId}`} className="underline">
                    {c.label}
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-t border-border align-top">
                <th scope="row" className="py-1 pr-4 font-normal text-muted">
                  {r.label}
                </th>
                {companies.map((c) => {
                  const col = columns.get(c.securityId);
                  return (
                    <td key={c.securityId} className="py-1 pr-4">
                      {col ? r.render(col) : "—"}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-xs text-muted">
        From Orion&apos;s own records as of {today}: your latest score runs and valuation versions, stored prices (risk from the last year of
        closes), provider dividends and the catalysts you entered. A gap below value is the base case over the last price; it is your estimate,
        not a forecast.
      </p>
    </div>
  );
}
