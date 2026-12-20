import Link from "next/link";
import type { PicksTrackRecordSummary } from "@/core/research/picks";

/**
 * How Orion's past picks did (D-052): per horizon, how many beat their
 * benchmark and the average returns; then the misses with the reason, bear case
 * and kill criterion recorded when they were picked. Shared by the Dashboard
 * and the weekly briefing.
 */
export function PicksTrackRecord({ record, heading: Heading = "h3" }: { record: PicksTrackRecordSummary; heading?: "h2" | "h3" }) {
  const Sub = Heading === "h2" ? "h3" : "h4";
  return (
    <section aria-labelledby="picks-track-record" className="mt-4">
      <Heading id="picks-track-record" className={Heading === "h2" ? "mb-2 text-lg font-semibold" : "text-sm font-medium"}>
        Picks track record
      </Heading>
      {record.picks === 0 ? (
        <p className="mt-1 text-sm text-muted">No picks recorded yet. Each week&apos;s picks are recorded on Monday evening and measured after 3, 6 and 12 months.</p>
      ) : (
        <>
          <p className="mt-1 text-xs text-muted">
            {record.picks} picks recorded since {record.firstWeek}. Total return (price and dividends) from the close each was picked at, against an index fund on
            the same market over the same dates. A hit beat its benchmark.
          </p>
          <table aria-label="Picks track record" className="mt-2 w-full text-sm tabular-nums">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th scope="col" className="font-normal">After</th>
                <th scope="col" className="font-normal">Hit rate</th>
                <th scope="col" className="font-normal">Average return</th>
                <th scope="col" className="font-normal">Benchmark</th>
                <th scope="col" className="font-normal">Waiting</th>
              </tr>
            </thead>
            <tbody>
              {record.horizons.map((h) => (
                <tr key={h.months}>
                  <th scope="row" className="font-normal">{h.months} months</th>
                  <td>{h.hitRate === null ? "–" : `${h.hitRate} (${h.hits} of ${h.compared})`}</td>
                  <td>{h.averageReturn ?? "–"}</td>
                  <td>{h.averageBenchmarkReturn ?? "–"}</td>
                  <td>
                    {h.pending}
                    {h.missingPrice > 0 && <span className="text-muted"> + {h.missingPrice} without a price</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {record.misses.length > 0 && (
            <>
              <Sub className="mt-3 text-sm font-medium">Misses</Sub>
              <ul aria-label="Missed picks" className="mt-1 flex flex-col gap-2 text-sm">
                {record.misses.map((m) => (
                  <li key={`${m.securityId}:${m.weekOf}`}>
                    <Link className="font-medium hover:underline" href={`/research/security/${m.securityId}`}>
                      {m.code}
                    </Link>{" "}
                    picked week of {m.weekOf}: {m.pickReturn} after {m.months} months
                    {m.benchmarkReturn !== null && (
                      <>
                        {" "}
                        against {m.benchmarkReturn} for {m.benchmarkLabel} ({m.excess})
                      </>
                    )}
                    .
                    <div className="text-xs text-muted">
                      Picked for: {m.topReason || "no reason recorded"}
                      {m.bearCase && <> · Risk named then: {m.bearCase}</>}
                      {m.provenWrongIf && <> · Proven wrong if: {m.provenWrongIf}</>}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}
