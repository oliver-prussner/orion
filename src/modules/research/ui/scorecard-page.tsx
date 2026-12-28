import { companyHref } from "@/lib/company-links";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { dateInTimeZone, type Decimal } from "@/core/finance";
import { CORRECTION_DAYS, CREDIBILITY_K, METHOD_LABELS, MIN_RESOLVED_FOR_ADJUSTMENT, type GroupScore, type TrackRecordGroup } from "@/core/predictions";
import { loadTrackRecord } from "@/core/predictions/load-track-record";
import { loadDecisionScores, type DecisionScores } from "../services/decision-scores";
import { loadScorecard, percent } from "../services/predictions";
import { describeAccuracy, loadForecastAccuracy } from "../services/retrospective";
import { PredictionTable } from "./predictions-section";
import { requireUserDb } from "@/core/auth/require-user-db";

const TIER_LABELS: Record<string, string> = { quality: "Quality", value: "Value", growth: "Growth", speculative: "Speculative", none: "No tier" };

/** Prediction scorecard (issue #196): how good ollie's probabilities and expected returns have been. */
export function ScorecardPage() {
  return (
    <section className="page">
      <p className="text-sm">
        <Link href="/research" className="underline">
          Research
        </Link>
      </p>
      <h1 className="mt-2 text-[1.6875rem] leading-tight font-bold tracking-tight">Prediction scorecard</h1>
      <p className="mt-2 max-w-3xl text-muted">
        Every valuation with a price and scenario probabilities is a prediction. Scenario odds are scored on the company&apos;s reported results for the forecast year, once you record
        them; returns are checked against the stored price, with splits and stored dividends counted. Nothing here can be edited afterwards.
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <ScorecardContent />
      </Suspense>
    </section>
  );
}

const score = (d: Decimal | null) => (d === null ? "–" : d.toFixed(3));

async function ScorecardContent() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <p className="mt-8 text-sm text-muted">{ctx.message}</p>;
  const { db, user } = ctx;
  const [{ predictions, corrected, scorecard }, decisions, forecasts] = await Promise.all([
    loadScorecard(db, user.id),
    loadDecisionScores(db, user.id, dateInTimeZone(new Date(), "Australia/Sydney")),
    loadForecastAccuracy(db, user.id),
  ]);
  const record = await loadTrackRecord(db, user.id);
  const notCounted = predictions.filter((p) => corrected.has(p.valuationVersionId)).length;

  return (
    <div className="mt-8 flex flex-col gap-10">
      <section aria-labelledby="summary">
        <h2 id="summary" className="text-lg font-semibold">
          Summary
        </h2>
        <p className="mt-2 text-sm">
          {scorecard.total} predictions: {scorecard.resolved} scored, {scorecard.pending} still open.
          {notCounted > 0 && (
            <span className="text-muted">
              {" "}
              {notCounted} more came from valuations corrected within {CORRECTION_DAYS} days. They stay in the list below, but only the corrected valuation counts.
            </span>
          )}
        </p>
        <p className="mt-1 text-sm">
          Average Brier score for scenario probabilities, scored on reported results: <strong>{score(scorecard.probabilities.meanBrier)}</strong> over{" "}
          {scorecard.probabilities.count} scored.{" "}
          <span className="text-muted">0 is perfect; always saying 25% bear, 50% base, 25% bull scores 0.375 when the base case happens.</span>
        </p>
        <p className="mt-1 text-sm">
          Scored on where the share price went instead: <strong>{score(scorecard.priceConvergence.meanBrier)}</strong> over {scorecard.priceConvergence.count}.{" "}
          <span className="text-muted">
            This measures the market, not your forecast, so it is kept out of the tables below. Predictions recorded before 19 December 2026 (method 1) were only scored this way.
          </span>
        </p>
        {scorecard.medianOfPasses.count > 0 && (
          <p className="mt-1 text-sm">
            Odds taken as the median of three independent passes: <strong>{score(scorecard.medianOfPasses.meanMedianBrier)}</strong> over {scorecard.medianOfPasses.count}, against{" "}
            <strong>{score(scorecard.medianOfPasses.meanPassBrier)}</strong> for the single passes. <span className="text-muted">Lower is better; a lower median score means taking the median helped.</span>
          </p>
        )}
      </section>

      <div className="grid gap-8 md:grid-cols-2">
        <GroupTable title="By risk tier" rows={scorecard.byRiskTier} label={(g) => TIER_LABELS[g] ?? g} />
        <GroupTable title="By sector" rows={scorecard.bySector} label={(g) => (g === "none" ? "No sector set" : g)} />
      </div>

      <section aria-labelledby="calibration">
        <h2 id="calibration" className="text-lg font-semibold">
          Calibration
        </h2>
        <p className="mt-1 text-sm text-muted">Each scenario probability, grouped: well calibrated means scenarios given about 30% come closest about 30% of the time.</p>
        <table className="mt-3 w-full max-w-xl text-left text-sm">
          <caption className="sr-only">Probability given against how often it happened</caption>
          <thead className="text-muted">
            <tr>
              <th className="py-1 pr-3 font-normal">Probability given</th>
              <th className="py-1 pr-3 text-right font-normal">Count</th>
              <th className="py-1 pr-3 text-right font-normal">Average given</th>
              <th className="py-1 text-right font-normal">Happened</th>
            </tr>
          </thead>
          <tbody>
            {scorecard.calibration.map((b) => (
              <tr key={b.from.toString()} className="border-t border-border">
                <td className="py-1 pr-3">
                  {percent(b.from).replace(".0", "")} to {percent(b.to).replace(".0", "")}
                </td>
                <td className="py-1 pr-3 text-right">{b.count}</td>
                <td className="py-1 pr-3 text-right">{b.meanProbability ? percent(b.meanProbability) : "–"}</td>
                <td className="py-1 text-right">{b.observedFrequency ? percent(b.observedFrequency) : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section aria-labelledby="returns">
        <h2 id="returns" className="text-lg font-semibold">
          Expected against realised yearly returns
        </h2>
        <table className="mt-3 w-full max-w-xl text-left text-sm">
          <caption className="sr-only">Expected return errors by holding period</caption>
          <thead className="text-muted">
            <tr>
              <th className="py-1 pr-3 font-normal">Holding period</th>
              <th className="py-1 pr-3 text-right font-normal">Scored</th>
              <th className="py-1 pr-3 text-right font-normal">Average error</th>
              <th className="py-1 text-right font-normal">Average size of error</th>
            </tr>
          </thead>
          <tbody>
            {scorecard.returnsByHorizon.map((h) => (
              <tr key={h.horizonYears} className="border-t border-border">
                <td className="py-1 pr-3">
                  {h.horizonYears} year{h.horizonYears === 1 ? "" : "s"}
                </td>
                <td className="py-1 pr-3 text-right">{h.count}</td>
                <td className="py-1 pr-3 text-right">{h.meanError ? percent(h.meanError) : "–"}</td>
                <td className="py-1 text-right">{h.meanAbsoluteError ? percent(h.meanAbsoluteError) : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-sm text-muted">Error is realised minus expected: below zero means the expected returns were too high. Dividends count only where Orion has stored them.</p>
      </section>

      <TrackRecordSection record={record} />

      <DecisionsTable scores={decisions} />

      <section aria-labelledby="forecast-figures">
        <h2 id="forecast-figures" className="text-lg font-semibold">
          Forecast figures against reported results
        </h2>
        <p className="mt-1 text-sm text-muted">Revenue, EBIT and free cash flow forecasts from every valuation, against what the companies later reported.</p>
        <p className="mt-2 text-sm">{describeAccuracy(forecasts.overall) ?? "No forecast year has a reported result yet."}</p>
        {forecasts.rows.length > 0 && (
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {forecasts.rows.map((r) => (
              <li key={r.securityId}>
                <Link href={companyHref(r.securityId, "forecasts-vs-results")} className="underline">
                  {r.security}
                </Link>
                : {describeAccuracy(r.summary)}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="ledger">
        <h2 id="ledger" className="mb-3 text-lg font-semibold">
          All predictions
        </h2>
        {predictions.length === 0 ? <p className="text-sm text-muted">No predictions yet. Save a valuation with a price and scenario probabilities.</p> : <PredictionTable predictions={predictions} showSecurity />}
      </section>
    </div>
  );
}

function GroupTable({ title, rows, label }: { title: string; rows: readonly GroupScore[]; label: (group: string) => string }) {
  return (
    <section aria-label={title}>
      <h2 className="text-lg font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-1 text-sm text-muted">Nothing scored yet.</p>
      ) : (
        <table className="mt-2 w-full text-left text-sm">
          <caption className="sr-only">{`Average Brier score ${title.toLowerCase()}`}</caption>
          <thead className="text-muted">
            <tr>
              <th className="py-1 pr-3 font-normal">Group</th>
              <th className="py-1 pr-3 text-right font-normal">Scored</th>
              <th className="py-1 text-right font-normal">Average Brier</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((g) => (
              <tr key={g.group} className="border-t border-border">
                <td className="py-1 pr-3">{label(g.group)}</td>
                <td className="py-1 pr-3 text-right">{g.count}</td>
                <td className="py-1 text-right">{score(g.meanBrier)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

const ACTION_LABELS: Record<string, string> = { buy: "Buy", hold: "Hold", sell: "Sell", pass: "Pass", watch: "Watch" };

/** How often the buy checks were overridden and how those buys did (issue #252), so overrides stay visible rather than becoming a habit. */
function OverrideSummary({ rows }: { rows: DecisionScores["rows"] }) {
  const overridden = rows.filter((r) => r.decision.gateOverrideReason);
  if (overridden.length === 0) return null;
  const scored = overridden.filter((r) => r.status === "scored" && r.score.helped !== null);
  const helped = scored.filter((r) => r.status === "scored" && r.score.helped).length;
  return (
    <p className="mt-1 text-sm">
      {overridden.length} {overridden.length === 1 ? "buy was" : "buys were"} recorded with the buy checks overridden
      {scored.length > 0 ? `; ${helped} of ${scored.length} with a verdict helped.` : "; none can be scored yet."}
    </p>
  );
}

function DecisionsTable({ scores }: { scores: DecisionScores }) {
  const { summary } = scores;
  return (
    <section aria-labelledby="decisions-vs-benchmark">
      <h2 id="decisions-vs-benchmark" className="text-lg font-semibold">
        Decisions against the benchmark
      </h2>
      <p className="mt-1 text-sm text-muted">
        Each decision&apos;s total return since the decision date (splits and stored dividends) against{" "}
        {scores.benchmark ? <strong>{scores.benchmark}</strong> : "the account benchmark"} over the same days. A buy or hold helped when the security did better; a sell or pass
        helped when it did worse.
      </p>
      {!scores.benchmark && (
        <p className="mt-2 text-sm">
          No benchmark yet. Set one under{" "}
          <Link href="/portfolio/performance" className="underline">
            How you&apos;re doing
          </Link>
          .
        </p>
      )}
      {scores.rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted">No decisions recorded yet.</p>
      ) : (
        <>
          <p className="mt-2 text-sm">
            {summary.scored === 0
              ? "No decision can be scored yet."
              : `${summary.helped} of ${summary.scored} decisions with a verdict helped (${percent(summary.hitRate!)}); net of costs, ${summary.helpedNet}${
                  summary.hitRateNet ? ` (${percent(summary.hitRateNet)})` : ""
                }.`}
          </p>
          <p className="mt-1 text-xs text-muted">
            Net of costs: a buy or sell is matched to your trades in that security within 14 days, and their brokerage counts against it.{" "}
            {scores.taxRatePercent !== null
              ? `A sell also counts the capital gains tax it crystallised at your ${scores.taxRatePercent.toString()}% marginal rate (from your investment policy), with gains on shares held over 12 months halved and losses counted as nothing. A calculation, not tax advice.`
              : "Tax is not counted: add your marginal tax rate to your investment policy to see sells after capital gains tax (a calculation, not tax advice)."}
            {scores.taxNotWorkedOut.length > 0 && ` Tax could not be worked out for ${scores.taxNotWorkedOut.join(", ")}: its ledger has a problem shown on the portfolio page.`}
          </p>
          <OverrideSummary rows={scores.rows} />
          <table className="mt-3 w-full text-left text-sm">
            <caption className="sr-only">Decisions against the benchmark</caption>
            <thead className="text-muted">
              <tr>
                <th className="py-1 pr-3 font-normal">Decided</th>
                <th className="py-1 pr-3 font-normal">Security</th>
                <th className="py-1 pr-3 font-normal">Decision</th>
                <th className="py-1 pr-3 text-right font-normal">Security</th>
                <th className="py-1 pr-3 text-right font-normal">Benchmark</th>
                <th className="py-1 pr-3 text-right font-normal">Brokerage and tax</th>
                <th className="py-1 font-normal">Result</th>
              </tr>
            </thead>
            <tbody>
              {scores.rows.map((r) => (
                <tr key={r.decision.id} className="border-t border-border">
                  <td className="py-1 pr-3 whitespace-nowrap">{r.decision.decidedOn}</td>
                  <td className="py-1 pr-3">
                    <Link href={companyHref(r.decision.securityId, "decisions")} className="underline">
                      {r.security}
                    </Link>
                  </td>
                  <td className="py-1 pr-3">
                    {ACTION_LABELS[r.decision.action] ?? r.decision.action}
                    {r.decision.gateOverrideReason && (
                      <span className="block text-xs text-muted" title={r.decision.gateOverrideReason}>
                        Buy checks overridden: {r.decision.gateOverrideReason}
                      </span>
                    )}
                  </td>
                  {r.status === "scored" ? (
                    <>
                      <td className="py-1 pr-3 text-right">{percent(r.score.securityReturn)}</td>
                      <td className="py-1 pr-3 text-right">{percent(r.score.benchmarkReturn)}</td>
                      <td className="py-1 pr-3 text-right">
                        {r.costs.brokerage === null && r.costs.tax === null
                          ? "none matched"
                          : [r.costs.brokerage && `${percent(r.costs.brokerage)} brokerage`, r.costs.tax && `${percent(r.costs.tax)} tax`].filter(Boolean).join(" + ")}
                      </td>
                      <td className="py-1">
                        {r.score.helped === null ? "No verdict" : r.score.helped ? "Helped" : "Hurt"} (to {r.to})
                        {r.score.friction && r.score.helpedNet !== r.score.helped && (
                          <span className="block text-xs">{r.score.helpedNet === null ? "No verdict" : r.score.helpedNet ? "Helped" : "Hurt"} net of costs</span>
                        )}
                      </td>
                    </>
                  ) : (
                    <td className="py-1 text-muted" colSpan={4}>
                      Waiting: {r.reason}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}

function groupLabel(g: TrackRecordGroup): string {
  if (g.key === "all") return "All forecasts";
  if (g.method && g.sector) return `${METHOD_LABELS[g.method]} · ${g.sector}`;
  return g.method ? METHOD_LABELS[g.method] : g.sector!;
}

/** What Orion has learned from its resolved forecasts, by method and sector. */
function TrackRecordSection({ record }: { record: readonly TrackRecordGroup[] }) {
  return (
    <section aria-labelledby="track-record">
      <h2 id="track-record" className="text-lg font-semibold">
        What Orion has learned from its forecasts
      </h2>
      <p className="mt-2 text-sm text-muted">
        Resolved forecasts grouped by valuation method and sector. Bias is realised minus expected yearly return: below zero means the forecasts were too high. &ldquo;Most
        likely came closest&rdquo; counts scenario forecasts scored on reported results where the scenario given the highest probability was the nearest. Once a group has{" "}
        {MIN_RESOLVED_FOR_ADJUSTMENT} resolved returns, new valuations in it show their returns read through this record, weighted by how much record there is (n ÷ (n +{" "}
        {CREDIBILITY_K})).
      </p>
      {record.length === 0 ? (
        <p className="mt-2 text-sm">Nothing has resolved yet, so there is no record to learn from.</p>
      ) : (
        <table className="mt-3 w-full text-left text-sm">
          <caption className="sr-only">Forecast track record by method and sector</caption>
          <thead className="text-muted">
            <tr>
              <th className="py-1 pr-3 font-normal">Group</th>
              <th className="py-1 pr-3 text-right font-normal">Returns resolved</th>
              <th className="py-1 pr-3 text-right font-normal">Bias</th>
              <th className="py-1 pr-3 text-right font-normal">Average miss</th>
              <th className="py-1 pr-3 text-right font-normal">Scenario forecasts</th>
              <th className="py-1 text-right font-normal">Most likely came closest</th>
            </tr>
          </thead>
          <tbody>
            {record.map((g) => (
              <tr key={g.key} className="border-t border-border">
                <th scope="row" className="py-1 pr-3 font-normal">
                  {groupLabel(g)}
                </th>
                <td className="py-1 pr-3 text-right">{g.returns.count}</td>
                <td className="py-1 pr-3 text-right">{g.returns.bias ? percent(g.returns.bias) : "–"}</td>
                <td className="py-1 pr-3 text-right">{g.returns.meanAbsoluteError ? percent(g.returns.meanAbsoluteError) : "–"}</td>
                <td className="py-1 pr-3 text-right">{g.scenarios.count}</td>
                <td className="py-1 text-right">{g.scenarios.hitRate ? `${percent(g.scenarios.hitRate)} (${g.scenarios.hits} of ${g.scenarios.count})` : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
