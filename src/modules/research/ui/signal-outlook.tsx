import type { StoredSignalOutlook } from "@/core/db/repositories/signal-outlooks";
import { outlookLine, signalRecordRows, type SignalTrackRecordView } from "@/core/research/signal-outlooks";

/** What Orion expected after one signal (D-054): the range, the evidence and the other side. */
export function SignalOutlookDetails({ outlook }: { outlook: StoredSignalOutlook | null }) {
  if (!outlook) return <p className="text-xs text-muted">Outcome estimate not written yet; the next daily run adds it.</p>;
  const { basis } = outlook;
  return (
    <details className="mt-1 text-xs">
      <summary className="cursor-pointer underline">What usually follows (estimate of {outlook.madeOn})</summary>
      <ul className="mt-1 flex flex-col gap-1">
        {outlook.estimates.map((e) => (
          <li key={e.months}>{outlookLine(e)}</li>
        ))}
      </ul>
      <p className="mt-1">
        <strong>Evidence:</strong> {basis.finding}{" "}
        {basis.source ? (
          <a href={basis.source.url} className="underline" rel="noreferrer" target="_blank">
            {basis.source.label}
          </a>
        ) : null}
      </p>
      <p className="mt-1">
        <strong>Why it may be wrong:</strong> {basis.caution}
      </p>
      <p className="mt-1 text-muted">
        An Orion estimate, not a forecast of this company. The width comes from{" "}
        {outlook.volatilityBasis === "own_prices" ? "how much this share has moved in the past year" : "an assumed volatility of 60% a year, because too few prices are stored"}. The centre is the
        published effect cut by 58%, the average fall once an effect is known
        {basis.ownResults.length > 0 ? `, moved by Orion's own ${basis.ownResults.map((r) => `${r.measured} results at ${r.months} months`).join(", ")}` : ""}. Measured against{" "}
        {outlook.benchmarkLabel ?? "no index"}.
      </p>
    </details>
  );
}

/** How each kind of signal has turned out against the market. */
export function SignalRecord({ view }: { view: SignalTrackRecordView }) {
  const rows = signalRecordRows(view.records);
  return (
    <section aria-labelledby="signal-record">
      <h2 id="signal-record" className="text-lg font-semibold">
        Were the signals right?
      </h2>
      <p className="mt-1 text-sm text-muted">
        Each signal is graded against an index fund 1, 3, 6 and 12 months later, from the first close after Orion made its estimate. A warning is right when the share lagged. About half the results should
        land inside the half range.
      </p>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted">No signal has an estimate yet.</p>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border">
                <th className="py-1 pr-3">Signal</th>
                <th className="py-1 pr-3">After</th>
                <th className="py-1 pr-3">Right</th>
                <th className="py-1 pr-3">Against the market</th>
                <th className="py-1 pr-3">Expected</th>
                <th className="py-1 pr-3">Inside half range</th>
                <th className="py-1 pr-3">Waiting</th>
                <th className="py-1 pr-3">Reading</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.kind}-${r.direction}-${r.months}`} className="border-b border-border/50">
                  <td className="py-1 pr-3">
                    {r.label}
                    {r.direction === "warning" ? " (warning)" : ""}
                  </td>
                  <td className="py-1 pr-3">{r.months === 1 ? "1 month" : `${r.months} months`}</td>
                  <td className="py-1 pr-3">{r.measured === 0 ? "n/a" : `${r.right} of ${r.measured}`}</td>
                  <td className="py-1 pr-3">{r.averageExcess ?? "n/a"}</td>
                  <td className="py-1 pr-3">{r.averageExpected ?? "n/a"}</td>
                  <td className="py-1 pr-3">{r.measured === 0 ? "n/a" : `${r.inHalfRange} of ${r.measured}`}</td>
                  <td className="py-1 pr-3">
                    {r.pending}
                    {r.missingPrice > 0 ? `, ${r.missingPrice} without a price` : ""}
                  </td>
                  <td className="py-1 pr-3 text-muted">{r.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
