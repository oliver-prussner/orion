import { fullDate } from "@/lib/ui/dates";
import type { StoredSignalOutlook } from "@/core/db/repositories/signal-outlooks";
import { marksToReview, outlookLine, percent, signalRecordRows, type SignalTrackRecordView } from "@/core/research/signal-outlooks";
import { BACKTEST_PERIOD, backtestTable } from "@/core/research/signal-backtest-results";
import { MIN_SIGNALS_FOR_LESSON, REVIEW_CAUSES, type SignalLesson } from "@/core/research/signal-reviews";
import { SIGNAL_LABELS, type SignalKind } from "@/core/research/signals";
import { toDecimal } from "@/core/finance";
import { Empty, Fold, Section } from "@/lib/ui/kit";
import { PhoneTable } from "@/lib/ui/phone-table";
import { rejectSignalReviewAction } from "./signal-actions";

/** What Orion expected after one signal (D-054): the range, the evidence and the other side. */
export function SignalOutlookDetails({ outlook, lessons = [] }: { outlook: StoredSignalOutlook | null; lessons?: readonly SignalLesson[] }) {
  if (!outlook) return <p className="text-xs text-muted">Outcome estimate not written yet; the next daily run adds it.</p>;
  const { basis } = outlook;
  return (
    <details className="mt-1 text-xs">
      <summary className="flex min-h-11 cursor-pointer items-center underline">What usually follows (estimate of {fullDate(outlook.madeOn)})</summary>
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

const after = (months: number) => (months === 1 ? "1 month" : `${months} months`);

/** How each kind of signal has turned out against the market. */
export function SignalRecord({ view }: { view: SignalTrackRecordView }) {
  const rows = signalRecordRows(view.records);
  return (
    <Section title="Were the signals right?" id="signal-record">
      <p className="mb-3 text-[0.9375rem] text-muted">Each signal is checked against an index fund 1, 3, 6 and 12 months later. A warning is right when the share lagged.</p>
      {rows.length === 0 ? (
        <Empty>No signal has an estimate yet.</Empty>
      ) : (
        <>
          <PhoneTable
            label="Were the signals right?"
            columns={["Signal", "After", "Right", "Against market", "Expected"]}
            rows={rows.map((r) => ({
              id: `${r.kind}-${r.direction}-${r.months}`,
              cells: [
                `${r.label}${r.direction === "warning" ? " (warning)" : ""}`,
                after(r.months),
                r.measured === 0 ? "none yet" : `${r.right} of ${r.measured}`,
                r.averageExcess ?? "none yet",
                r.averageExpected ?? "none",
              ],
              detail: (
                <>
                  <p>{r.note}.</p>
                  <p>
                    {r.measured > 0 && `${r.inHalfRange} of ${r.measured} landed inside the half range. `}
                    {r.pending} still waiting{r.missingPrice > 0 ? `, ${r.missingPrice} without a price` : ""}.
                  </p>
                </>
              ),
            }))}
          />
          <p className="mt-2.5 text-sm text-muted">Measured from the first close after Orion made its estimate. About half the results should land inside the half range. Tap a row for more.</p>
        </>
      )}
    </Section>
  );
}

/** What the rules did on past US data (D-059). Kept apart from the live record above it. */
export function SignalBacktest() {
  const rows = backtestTable();
  const kinds = [...new Set(rows.map((r) => r.kind))];
  return (
    <Section title="How the rules did in the past" id="signal-backtest">
      <p className="mb-3 text-[0.9375rem] text-muted">A test on old data, not Orion&apos;s live record: the rules run over US filings from {BACKTEST_PERIOD}, failed companies included. Past results may not repeat.</p>
      <div className="flex flex-col gap-3">
        {kinds.map((kind) => (
          <Fold key={kind} summary={SIGNAL_LABELS[kind]}>
            <PhoneTable
              label={`${SIGNAL_LABELS[kind]}, past results`}
              columns={["Worth", "After", "Average", "Beat it"]}
              rows={rows
                .filter((r) => r.kind === kind)
                .map((r) => ({
                  id: `${r.size}-${r.months}`.replace(/\W+/g, "-"),
                  cells: [r.size, after(r.months), r.average, r.beat],
                  detail: (
                    <p>
                      {r.measured.toLocaleString("en-AU")} cases. Against companies the same size: {r.overAverage}
                      {r.clear ? "" : ", which could be chance"}.
                    </p>
                  ),
                }))}
            />
          </Fold>
        ))}
      </div>
      <p className="mt-2.5 text-sm text-muted">Average is against the S&amp;P 500, and &ldquo;beat it&rdquo; is how many did better than it. Dividends are left out. No free source has years of ASX prices, so the Australian rules are not tested.</p>
    </Section>
  );
}

const RECENT_REVIEWS = 10;

/** Why measured signals turned out as they did, and the causes that repeat (D-055). */
export function SignalReviews({ view }: { view: SignalTrackRecordView }) {
  const waiting = marksToReview(view).length;
  return (
    <Section title="Why they were right or wrong" id="signal-reviews">
      <p className="mb-3 text-[0.9375rem] text-muted">
        Claude names the main cause of each result. A cause becomes a lesson once {MIN_SIGNALS_FOR_LESSON} different signals share it. This never changes an estimate; only results do.
      </p>
      {view.lessons.length > 0 && (
        <ul aria-label="Lessons" className="card mb-3 divide-y divide-border px-4 text-[0.9375rem]">
          {view.lessons.map((l) => (
            <li key={l.text} className="py-3">
              {l.text}
            </li>
          ))}
        </ul>
      )}
      {view.reviews.length === 0 ? (
        <Empty>{waiting === 0 ? "No result to review yet. The first come a month after a signal." : `${waiting} waiting for a review.`}</Empty>
      ) : (
        <ul className="card divide-y divide-border px-4 text-[0.9375rem]">
          {view.reviews.slice(0, RECENT_REVIEWS).map((r) => (
            <li key={r.id} className="py-3.5">
              <p className="font-semibold">
                {r.code}: {SIGNAL_LABELS[r.kind as SignalKind] ?? r.kind}
              </p>
              <p className="mt-0.5 text-[0.84375rem] text-muted">
                <span className={r.right ? "text-positive" : "text-negative"}>{r.right ? "Right" : "Wrong"}</span> after {after(r.months)}, {percent(toDecimal(r.result.excess), 1)} against the market. {REVIEW_CAUSES[r.cause]}.
              </p>
              <p className="mt-1.5">{r.explanation}</p>
              <p className="mt-1.5 text-sm text-muted">
                {r.source}, not checked by ollie.{" "}
                {r.evidence.map((e) => (
                  <a key={e.url} href={e.url} className="mr-2 underline" rel="noreferrer" target="_blank">
                    {e.title} ({fullDate(e.publishedOn)})
                  </a>
                ))}
              </p>
              <form action={rejectSignalReviewAction}>
                <input type="hidden" name="reviewId" value={r.id} />
                <button type="submit" className="min-h-11 text-sm font-semibold" aria-label={`Reject the review of ${r.code} after ${r.months} months`}>
                  I disagree, drop this
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
