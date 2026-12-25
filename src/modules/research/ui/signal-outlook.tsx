import type { StoredSignalOutlook } from "@/core/db/repositories/signal-outlooks";
import { marksToReview, outlookLine, percent, signalRecordRows, type SignalTrackRecordView } from "@/core/research/signal-outlooks";
import { BACKTEST_PERIOD, backtestTable } from "@/core/research/signal-backtest-results";
import { MIN_SIGNALS_FOR_LESSON, REVIEW_CAUSES, type SignalLesson } from "@/core/research/signal-reviews";
import { SIGNAL_LABELS, type SignalKind } from "@/core/research/signals";
import { toDecimal } from "@/core/finance";
import { rejectSignalReviewAction } from "./signal-actions";

/** What Orion expected after one signal (D-054): the range, the evidence and the other side. */
export function SignalOutlookDetails({ outlook, lessons = [] }: { outlook: StoredSignalOutlook | null; lessons?: readonly SignalLesson[] }) {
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
      {basis.backtest && (
        <p className="mt-1">
          <strong>Orion&apos;s test on past data ({basis.backtest.period}):</strong> {basis.backtest.summary}
        </p>
      )}
      <p className="mt-1">
        <strong>{basis.backtest ? "Published study" : "Evidence"}:</strong> {basis.finding}{" "}
        {basis.source ? (
          <a href={basis.source.url} className="underline" rel="noreferrer" target="_blank">
            {basis.source.label}
          </a>
        ) : null}
      </p>
      <p className="mt-1">
        <strong>Why it may be wrong:</strong> {basis.caution}
      </p>
      {lessons
        .filter((l) => l.kind === outlook.kind && l.direction === outlook.direction)
        .map((l) => (
          <p key={l.text} className="mt-1">
            <strong>Learned from past signals:</strong> {l.text}
          </p>
        ))}
      <p className="mt-1 text-muted">
        An Orion estimate, not a forecast of this company. The width comes from{" "}
        {outlook.volatilityBasis === "own_prices" ? "how much this share has moved in the past year" : "an assumed volatility of 60% a year, because too few prices are stored"}. The centre is{" "}
        {basis.backtest ? "Orion's own test on past data, moved towards zero for chance" : "the published effect cut by 58%, the average fall once an effect is known"}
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

/** What the rules did on past US data (D-059). Kept apart from the live record above it. */
export function SignalBacktest() {
  return (
    <section aria-labelledby="signal-backtest">
      <h2 id="signal-backtest" className="text-lg font-semibold">
        How the rules did in the past (backtest)
      </h2>
      <p className="mt-1 text-sm text-muted">
        Not Orion&apos;s live record: the rules were run over US filings from {BACKTEST_PERIOD}, failed companies included, and measured the same way. Dividends are left out. No free source has years of
        ASX prices, so the Australian rules are not tested. Past results may not repeat.
      </p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border">
              <th className="py-1 pr-3">Signal</th>
              <th className="py-1 pr-3">Company worth</th>
              <th className="py-1 pr-3">After</th>
              <th className="py-1 pr-3">Cases</th>
              <th className="py-1 pr-3">Average against the S&amp;P 500</th>
              <th className="py-1 pr-3">Beat it</th>
              <th className="py-1 pr-3">Against companies the same size</th>
            </tr>
          </thead>
          <tbody>
            {backtestTable().map((r) => (
              <tr key={`${r.kind}-${r.size}-${r.months}`} className="border-b border-border/50">
                <td className="py-1 pr-3">{SIGNAL_LABELS[r.kind]}</td>
                <td className="py-1 pr-3">{r.size}</td>
                <td className="py-1 pr-3">{r.months} months</td>
                <td className="py-1 pr-3">{r.measured.toLocaleString("en-AU")}</td>
                <td className="py-1 pr-3">{r.average}</td>
                <td className="py-1 pr-3">{r.beat}</td>
                <td className="py-1 pr-3">
                  {r.overAverage}
                  {r.clear ? "" : " (could be chance)"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const RECENT_REVIEWS = 10;

/** Why measured signals turned out as they did, and the causes that repeat (D-055). */
export function SignalReviews({ view }: { view: SignalTrackRecordView }) {
  const waiting = marksToReview(view).length;
  return (
    <section aria-labelledby="signal-reviews">
      <h2 id="signal-reviews" className="text-lg font-semibold">
        Why they were right or wrong
      </h2>
      <p className="mt-1 text-sm text-muted">
        Claude reviews each measured signal and names its main cause. A cause becomes a lesson once {MIN_SIGNALS_FOR_LESSON} different signals share it. Reviews never change an estimate; only measured
        results do.
      </p>
      {view.lessons.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-sm">
          {view.lessons.map((l) => (
            <li key={l.text}>{l.text}</li>
          ))}
        </ul>
      )}
      {view.reviews.length === 0 ? (
        <p className="mt-2 text-sm text-muted">{waiting === 0 ? "No result to review yet. The first come a month after a signal." : `${waiting} waiting for a review.`}</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-3 text-sm">
          {view.reviews.slice(0, RECENT_REVIEWS).map((r) => (
            <li key={r.id}>
              <p>
                <strong>
                  {r.code}: {SIGNAL_LABELS[r.kind as SignalKind] ?? r.kind}
                </strong>
                , {r.right ? "right" : "wrong"} after {r.months === 1 ? "1 month" : `${r.months} months`} ({percent(toDecimal(r.result.excess), 1)} against the market). {REVIEW_CAUSES[r.cause]}.
              </p>
              <p className="mt-1">{r.explanation}</p>
              <p className="mt-1 text-xs text-muted">
                {r.source}, not checked by ollie.{" "}
                {r.evidence.map((e) => (
                  <a key={e.url} href={e.url} className="mr-2 underline" rel="noreferrer" target="_blank">
                    {e.title} ({e.publishedOn})
                  </a>
                ))}
              </p>
              <form action={rejectSignalReviewAction}>
                <input type="hidden" name="reviewId" value={r.id} />
                <button type="submit" className="mt-1 text-xs underline" aria-label={`Reject the review of ${r.code} after ${r.months} months`}>
                  I disagree, drop this review
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
