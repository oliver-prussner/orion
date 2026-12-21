import type { SecurityRow } from "@/core/db/repositories/securities";
import type { Attribution, Decimal } from "@/core/finance";
import { grouped } from "./exposure-table";

const cell = "py-1 pr-3 text-right tabular-nums";
const head = "py-1 pr-3 text-right font-normal";

function percent(value: Decimal | null): string {
  return value === null ? "–" : `${value.times(100).toDecimalPlaces(2, 4).toFixed(2)}%`;
}

function signed(value: Decimal): string {
  return value.isNegative() ? "text-red-600 dark:text-red-400" : "";
}

/**
 * Where the account's return came from over the measured period (performance
 * attribution): per holding and per sector, the gain split into price,
 * currency, dividends and fees, and stock selection against each benchmark.
 */
export function AttributionSection({
  attribution,
  note,
  securities,
  currency,
}: {
  attribution: Attribution | null;
  note: string | null;
  securities: Map<string, SecurityRow>;
  currency: string;
}) {
  if (!attribution) return note ? <p className="text-sm text-muted">Where the return came from cannot be worked out: {note}</p> : null;
  const a = attribution;
  const compared = a.benchmarks.filter((b) => b.benchmarkReturn !== null);
  const name = (id: string) => securities.get(id)?.ticker ?? "?";

  return (
    <div data-section="attribution" className="flex flex-col gap-4">
      <p className="text-sm text-muted">
        {a.from} to {a.to}. Gain of {grouped(a.gain, 2)} {currency} = share prices {grouped(a.price, 2)} + currency {grouped(a.currency, 2)} +
        dividends {grouped(a.dividends, 2)} − brokerage and fees {grouped(a.fees, 2)}. Return on average money invested: {percent(a.return)}.
      </p>

      <ul className="flex flex-col gap-1 text-sm">
        {a.benchmarks.map((b) => (
          <li key={b.label}>
            {b.benchmarkReturn === null ? (
              <span className="text-muted">
                {b.label}: {b.note}
              </span>
            ) : (
              <>
                {b.label}: {percent(b.benchmarkReturn)}. Your holdings{" "}
                <span className={signed(b.excess!)}>
                  {b.excess!.isNegative() ? "trailed" : "beat"} it by {percent(b.excess!.abs())}
                </span>
                .
              </>
            )}
          </li>
        ))}
        {a.benchmarks.length === 0 && <li className="text-muted">Set a benchmark below to see stock selection against the market.</li>}
      </ul>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Return by holding</caption>
          <thead className="text-muted">
            <tr>
              <th className="py-1 pr-3 font-normal">Holding</th>
              <th className={head}>Share of money</th>
              <th className={head}>Own return</th>
              <th className={head}>Gain ({currency})</th>
              <th className={head}>Price</th>
              <th className={head}>Currency</th>
              <th className={head}>Dividends</th>
              <th className={head}>Fees</th>
              <th className={head}>Contribution</th>
              {compared.map((b) => (
                <th key={b.label} className={head}>
                  Selection vs {b.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {a.holdings.map((h) => (
              <tr key={h.securityId}>
                <td className="py-1 pr-3 font-medium">{name(h.securityId)}</td>
                <td className={cell}>{percent(h.weight)}</td>
                <td className={cell}>{percent(h.ownReturn)}</td>
                <td className={`${cell} ${signed(h.gain)}`}>{grouped(h.gain, 2)}</td>
                <td className={cell}>{grouped(h.price, 2)}</td>
                <td className={cell}>{grouped(h.currency, 2)}</td>
                <td className={cell}>{grouped(h.dividends, 2)}</td>
                <td className={cell}>{grouped(h.fees, 2)}</td>
                <td className={`${cell} ${signed(h.contribution)}`}>{percent(h.contribution)}</td>
                {compared.map((b) => {
                  const s = b.selectionByHolding.get(h.securityId)!;
                  return (
                    <td key={b.label} className={`${cell} ${signed(s)}`}>
                      {percent(s)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Return by sector</caption>
          <thead className="text-muted">
            <tr>
              <th className="py-1 pr-3 font-normal">Sector</th>
              <th className={head}>Share of money</th>
              <th className={head}>Gain ({currency})</th>
              <th className={head}>Price</th>
              <th className={head}>Currency</th>
              <th className={head}>Dividends</th>
              <th className={head}>Fees</th>
              <th className={head}>Contribution</th>
              {compared.map((b) => (
                <th key={b.label} className={head}>
                  Selection vs {b.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {a.sectors.map((s) => (
              <tr key={s.sector}>
                <td className="py-1 pr-3">{s.sector}</td>
                <td className={cell}>{percent(s.weight)}</td>
                <td className={`${cell} ${signed(s.gain)}`}>{grouped(s.gain, 2)}</td>
                <td className={cell}>{grouped(s.price, 2)}</td>
                <td className={cell}>{grouped(s.currency, 2)}</td>
                <td className={cell}>{grouped(s.dividends, 2)}</td>
                <td className={cell}>{grouped(s.fees, 2)}</td>
                <td className={`${cell} ${signed(s.contribution)}`}>{percent(s.contribution)}</td>
                {compared.map((b) => {
                  const v = b.selectionBySector.get(s.sector)!;
                  return (
                    <td key={b.label} className={`${cell} ${signed(v)}`}>
                      {percent(v)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted">
        Contribution is a holding&apos;s gain over the average money invested in all holdings, so contributions add up to the return above.
        Selection is the contribution less what the same money would have made in the benchmark; selections add up to the difference from the
        benchmark. Currency is what exchange-rate moves added to foreign holdings. Benchmark returns are price only (no dividends), so they
        understate the market by roughly its dividend yield. Sectors come from Allocation; set any missing ones there.
      </p>
    </div>
  );
}
