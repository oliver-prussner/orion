import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import type { StoredPrediction } from "@/core/db/repositories/predictions";
import { dateInTimeZone, signedPercent, type Decimal } from "@/core/finance";
import { CORRECTION_DAYS, CREDIBILITY_K, METHOD_LABELS, MIN_RESOLVED_FOR_ADJUSTMENT, type GroupScore, type Scorecard, type TrackRecordGroup } from "@/core/predictions";
import { loadTrackRecord } from "@/core/predictions/load-track-record";
import { companyHref } from "@/lib/company-links";
import { OpenTopic } from "@/lib/ui/open-topic";
import { Empty, Fold, Halves, HeroValue, LinkRow, PageTitle, Section, SmallPrint, Topic, Topics } from "@/lib/ui/kit";
import { PhoneTable } from "@/lib/ui/phone-table";
import { ShareBar } from "@/lib/ui/share-bar";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { loadDecisionScores, type DecisionScoreRow, type DecisionScores } from "../services/decision-scores";
import { loadScorecard, percent } from "../services/predictions";
import { describeAccuracy, loadForecastAccuracy } from "../services/retrospective";
import { PredictionsByCompany } from "./predictions-section";
import { fullDate } from "./reading";

const TIER_LABELS: Record<string, string> = { quality: "Quality", value: "Value", growth: "Growth", speculative: "Speculative", none: "No tier" };
const NOTE = "text-sm text-muted";

/** Prediction scorecard (issue #196): how good ollie's probabilities and expected returns have been. */
export function ScorecardPage() {
  return (
    <section className="page">
      <PageTitle title="How good are Orion's calls?" back={{ href: "/research", label: "Companies" }}>
        Every valuation predicts something. This is how those predictions turned out. Nothing here can be edited afterwards.
      </PageTitle>
      <div className="mt-6">
        <Suspense fallback={<LoadingScreen parts={["heading", "figure", "text", "bars"]} className="flex flex-col gap-7" />}>
          <ScorecardContent />
        </Suspense>
      </div>
    </section>
  );
}

const score = (d: Decimal | null) => (d === null ? "none yet" : d.toFixed(3));
const signed = (d: Decimal | null) => (d === null ? "none yet" : signedPercent(d));

async function ScorecardContent() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Empty>{ctx.message}</Empty>;
  const { db, user } = ctx;
  const [{ predictions, corrected, scorecard }, decisions, forecasts, record] = await Promise.all([
    loadScorecard(db, user.id),
    loadDecisionScores(db, user.id, dateInTimeZone(new Date(), "Australia/Sydney")),
    loadForecastAccuracy(db, user.id),
    loadTrackRecord(db, user.id),
  ]);
  const accuracy = describeAccuracy(forecasts.overall);
  const missed = forecasts.overall.meanAbsolutePercentError;

  return (
    <>
    <OpenTopic />
    <Halves flush>
      <Summary scorecard={scorecard} notCounted={predictions.filter((p) => corrected.has(p.valuationVersionId)).length} />
      <>
        <Section title="Each kind of call">
          <Topics>
            <Calibration scorecard={scorecard} />
            <Returns scorecard={scorecard} firstDue={firstDue(predictions.filter((p) => !corrected.has(p.valuationVersionId)))} />
            <Decisions scores={decisions} />
            <Topic id="forecast-figures" title="Forecast figures against reported results" answer={accuracy ? `${forecasts.overall.compared} compared${missed ? `, out by ${percent(missed)} on average` : ""}` : "No forecast year has a reported result yet"}>
              <p className={NOTE}>Orion compares each revenue, EBIT and free cash flow forecast with what the company later reports. {accuracy}</p>
              {forecasts.rows.length > 0 && (
                <ul aria-label="Forecasts by company" className="divide-y divide-border">
                  {forecasts.rows.map((r) => (
                    <LinkRow key={r.securityId} href={companyHref(r.securityId, "forecasts-vs-results")} title={r.security} detail={describeAccuracy(r.summary)} />
                  ))}
                </ul>
              )}
            </Topic>
            <TrackRecord record={record} />
          </Topics>
        </Section>
        <Ledger predictions={predictions} corrected={corrected} />
      </>
    </Halves>
    </>
  );
}

/** The state of play, then what the scores mean in words. */
function Summary({ scorecard, notCounted }: { scorecard: Scorecard; notCounted: number }) {
  const { probabilities, priceConvergence, medianOfPasses } = scorecard;
  return (
    <Section title="Summary">
      <div className="card p-4">
        <HeroValue
          label="Predictions checked so far"
          value={scorecard.resolved.toLocaleString("en-AU")}
          unit={`of ${scorecard.total.toLocaleString("en-AU")}`}
          figures={[
            { label: "Your odds, on reported results", text: score(probabilities.meanBrier), detail: `${probabilities.count} scored`, tone: probabilities.meanBrier ? undefined : "unknown" },
            { label: "On where the price went", text: score(priceConvergence.meanBrier), detail: `${priceConvergence.count} scored`, tone: priceConvergence.meanBrier ? undefined : "unknown" },
          ]}
          note="0 is perfect and lower is better. For comparison, always giving 50% to the most likely case and 25% to each side scores 0.375 when the most likely case happens."
        />
      </div>
      <div className="mt-1">
      <SmallPrint summary="What these scores mean">
        <div className="flex flex-col gap-2">
        <p>
          The first score is the one that counts: it judges your forecast of the business. The price score measures the market, so it is kept out of everything below. Predictions recorded before
          19 December 2026 were only scored on price.
        </p>
        {notCounted > 0 && (
          <p>
            {notCounted} more came from valuations corrected within {CORRECTION_DAYS} days. Only the corrected valuation counts.
          </p>
        )}
        {medianOfPasses.count > 0 && (
          <p>
            Taking the middle of three independent passes scored {score(medianOfPasses.meanMedianBrier)} over {medianOfPasses.count}, against {score(medianOfPasses.meanPassBrier)} for single
            passes.
          </p>
        )}
        </div>
      </SmallPrint>
      </div>
    </Section>
  );
}

const range = (from: Decimal, to: Decimal) => `${from.times(100).toFixed(0)}% to ${to.times(100).toFixed(0)}%`;

/** What was given against what happened, one bar for each group that has a result, then the same score by tier and sector. */
function Calibration({ scorecard }: { scorecard: Scorecard }) {
  const buckets = scorecard.calibration.filter((b) => b.meanProbability && b.observedFrequency);
  return (
    <Topic
      id="calibration"
      title="When you say 30%, does it happen 30% of the time?"
      answer={buckets.length === 0 ? "Nothing scored on reported results yet" : `${scorecard.probabilities.count} scored, average ${score(scorecard.probabilities.meanBrier)}`}
    >
      {buckets.length === 0 ? (
        <p className={NOTE}>The first bars appear once a company reports a year you forecast.</p>
      ) : (
        <>
          <ul aria-label="Odds given against how often it happened" className="flex flex-col gap-4">
            {buckets.map((b) => (
              <li key={b.from.toString()}>
                <ShareBar
                  label={
                    <>
                      You said {range(b.from, b.to)} <span className="text-sm text-muted">({b.count === 1 ? "once" : `${b.count} times`})</span>
                    </>
                  }
                  value={`${percent(b.observedFrequency!)} happened`}
                  share={b.observedFrequency!.times(100).toNumber()}
                  was={b.meanProbability!.times(100).toNumber()}
                />
              </li>
            ))}
          </ul>
          <p className={NOTE}>The bright bar is how often it happened; the pale one behind it is the odds you gave. The closer their ends, the better.</p>
        </>
      )}
      {(scorecard.byRiskTier.length > 0 || scorecard.bySector.length > 0) && (
        <div className="grid gap-4">
          <Groups title="By risk tier" rows={scorecard.byRiskTier} label={(g) => TIER_LABELS[g] ?? g} />
          <Groups title="By sector" rows={scorecard.bySector} label={(g) => (g === "none" ? "No sector set" : g)} />
        </div>
      )}
    </Topic>
  );
}

function Groups({ title, rows, label }: { title: string; rows: readonly GroupScore[]; label: (group: string) => string }) {
  if (rows.length === 0) return null;
  return <PhoneTable label={`Score ${title.toLowerCase()}`} columns={[title, "Scored", "Score"]} rows={rows.map((g, i) => ({ id: `g${i}`, cells: [label(g.group), g.count, score(g.meanBrier)] }))} />;
}

/** The first day an open yearly return can be checked. */
const firstDue = (counted: readonly StoredPrediction[]) =>
  counted
    .filter((p) => p.kind === "expected_return" && !p.resolution)
    .map((p) => p.resolvesOn)
    .sort()[0];

function Returns({ scorecard, firstDue }: { scorecard: Scorecard; firstDue?: string }) {
  const scored = scorecard.returnsByHorizon.filter((h) => h.count > 0);
  const [soonest] = scored;
  return (
    <Topic
      id="returns"
      title="Expected against realised yearly returns"
      answer={soonest ? `After ${soonest.horizonYears} ${soonest.horizonYears === 1 ? "year" : "years"}, ${soonest.count} scored, out by ${signed(soonest.meanError)} on average` : firstDue ? `The first is checked on ${fullDate(firstDue)}` : "No expected return has reached its date yet"}
    >
      {scored.length === 0 ? (
        <p className={NOTE}>Each is checked after {scorecard.returnsByHorizon.map((h) => h.horizonYears).join(", ").replace(/, (\d+)$/, " and $1")} years.</p>
      ) : (
        <>
          <PhoneTable
            label="Expected return errors by holding period"
            columns={["Held for", "Scored", "Average error", "Average miss"]}
            rows={scored.map((h) => ({
              id: `y${h.horizonYears}`,
              cells: [`${h.horizonYears} year${h.horizonYears === 1 ? "" : "s"}`, h.count, signed(h.meanError), h.meanAbsoluteError ? percent(h.meanAbsoluteError) : "none yet"],
            }))}
          />
          <p className={NOTE}>Error is what happened minus what was expected, so below zero means expectations were too high. Dividends count only where Orion has them stored.</p>
        </>
      )}
    </Topic>
  );
}

const ACTION_LABELS: Record<string, string> = { buy: "Buy", hold: "Hold", sell: "Sell", pass: "Pass", watch: "Watch" };
const verdict = (helped: boolean | null) => (helped === null ? "No verdict" : helped ? "Helped" : "Hurt");

/** How often the buy checks were overridden and how those buys did (issue #252), so overrides stay visible rather than becoming a habit. */
function OverrideSummary({ rows }: { rows: DecisionScores["rows"] }) {
  const overridden = rows.filter((r) => r.decision.gateOverrideReason);
  if (overridden.length === 0) return null;
  const scored = overridden.filter((r) => r.status === "scored" && r.score.helped !== null);
  const helped = scored.filter((r) => r.status === "scored" && r.score.helped).length;
  return (
    <p>
      {overridden.length} {overridden.length === 1 ? "buy was" : "buys were"} recorded with the buy checks overridden
      {scored.length > 0 ? `; ${helped} of ${scored.length} with a verdict helped.` : "; none can be scored yet."}
    </p>
  );
}

function DecisionDetail({ row }: { row: DecisionScoreRow }) {
  const { decision } = row;
  return (
    <div className="flex flex-col gap-1.5 text-sm">
      <p>
        Decided {fullDate(decision.decidedOn)}.{" "}
        {row.status === "waiting"
          ? `Waiting: ${row.reason}.`
          : `Measured to ${fullDate(row.to)}. ${
              row.costs.brokerage === null && row.costs.tax === null
                ? "No matching trade, so no costs."
                : `Costs: ${[row.costs.brokerage && `${percent(row.costs.brokerage)} brokerage`, row.costs.tax && `${percent(row.costs.tax)} tax`].filter(Boolean).join(" and ")}.`
            }`}
      </p>
      {row.status === "scored" && row.score.friction && row.score.helpedNet !== row.score.helped && <p>{verdict(row.score.helpedNet)} once costs are counted.</p>}
      {decision.gateOverrideReason && <p>Buy checks overridden: {decision.gateOverrideReason}</p>}
      <Link href={companyHref(decision.securityId, "decisions")} className="tap self-start font-semibold underline">
        See the decision
      </Link>
    </div>
  );
}

function Decisions({ scores }: { scores: DecisionScores }) {
  const { summary } = scores;
  return (
    <Topic
      id="decisions-vs-benchmark"
      title="Your decisions against the market"
      answer={
        scores.rows.length === 0
          ? "No decisions recorded yet"
          : summary.scored === 0
            ? `${scores.rows.length} recorded, none can be scored yet`
            : `${summary.helped} of ${summary.scored} with a verdict helped (${percent(summary.hitRate!)})`
      }
    >
      {!scores.benchmark && <p className={NOTE}>Orion has no index fund to compare with yet.</p>}
      {scores.rows.length === 0 ? (
        <p className={NOTE}>Record why you bought, held or sold on a company&apos;s screen, and Orion checks later whether it helped.</p>
      ) : (
        <>
          {summary.scored > 0 && (
            <p className={NOTE}>
              After costs, {summary.helpedNet} helped{summary.hitRateNet ? ` (${percent(summary.hitRateNet)})` : ""}.
            </p>
          )}
          <PhoneTable
            label="Each decision and its result"
            columns={["Decision", "Result", "Company", scores.benchmark ?? "Benchmark"]}
            rows={scores.rows.map((r) => ({
              id: r.decision.id,
              cells: [
                <span key="d" className="block">
                  {r.security.replace(/^.*:/, "")} <span className="block text-sm font-normal text-muted">{ACTION_LABELS[r.decision.action] ?? r.decision.action}</span>
                </span>,
                r.status === "scored" ? (
                  <span key="r" className={`font-sans ${r.score.helped === null ? "text-muted" : r.score.helped ? "text-positive" : "text-negative"}`}>
                    {verdict(r.score.helped)}
                  </span>
                ) : (
                  <span key="r" className="font-sans text-muted">
                    Waiting
                  </span>
                ),
                r.status === "scored" ? signedPercent(r.score.securityReturn) : "",
                r.status === "scored" ? signedPercent(r.score.benchmarkReturn) : "",
              ],
              detail: <DecisionDetail row={r} />,
            }))}
          />
          <div className={NOTE}>
            <OverrideSummary rows={scores.rows} />
          </div>
          <SmallPrint>
            <div className="flex flex-col gap-2">
            <p>
              Total returns since the decision, both in the currency of {scores.benchmark ?? "the benchmark"}, so a move in the exchange rate counts as it did for you. Dividends count once Orion has read them for both the company and the benchmark. A buy or hold helped when the company beat {scores.benchmark ?? "the benchmark"} over the same days; a sell or pass helped when it
              did worse.
            </p>
            <p>
              Costs: a buy or sell is matched to your trades in that company within 14 days, and their brokerage counts against it.{" "}
              {scores.taxRatePercent !== null
                ? `A sell also counts the capital gains tax at your ${scores.taxRatePercent.toString()}% marginal rate (from your investment policy), with gains on shares held over 12 months halved and losses counted as nothing. A calculation, not tax advice.`
                : "Tax is not counted: add your marginal tax rate to your investment policy to see sells after capital gains tax (a calculation, not tax advice)."}
              {scores.taxNotWorkedOut.length > 0 && ` Tax could not be worked out for ${scores.taxNotWorkedOut.join(", ")}: its ledger has a problem shown on the portfolio page.`}
            </p>
            </div>
          </SmallPrint>
        </>
      )}
    </Topic>
  );
}

function groupLabel(g: TrackRecordGroup): string {
  if (g.key === "all") return "All forecasts";
  if (g.method && g.sector) return `${METHOD_LABELS[g.method]} · ${g.sector}`;
  return g.method ? METHOD_LABELS[g.method] : g.sector!;
}

/** What Orion has learned from its resolved forecasts, by method and sector. */
function TrackRecord({ record }: { record: readonly TrackRecordGroup[] }) {
  return (
    <Topic id="track-record" title="What Orion has learned from its forecasts" answer={record.length === 0 ? "Nothing has resolved yet" : `By method and sector, from ${record.find((g) => g.key === "all")?.scenarios.count ?? 0} checked`}>
      {record.length > 0 && (
        <PhoneTable
          label="Forecast track record by method and sector"
          columns={["Forecasts", "Bias", "Average miss", "Returns checked", "Likeliest case won"]}
          rows={record.map((g, i) => ({
            id: `t${i}`,
            cells: [
              groupLabel(g),
              signed(g.returns.bias),
              g.returns.meanAbsoluteError ? percent(g.returns.meanAbsoluteError) : "none yet",
              g.returns.count,
              g.scenarios.hitRate ? `${g.scenarios.hits} of ${g.scenarios.count} (${percent(g.scenarios.hitRate)})` : "none yet",
            ],
          }))}
        />
      )}
      <p className={NOTE}>
        Bias is what happened minus what was expected each year, so below zero means the forecasts were too high. The last column counts how often the case given the best odds came closest to the
        reported result. After {MIN_RESOLVED_FOR_ADJUSTMENT} checked returns in a group, new valuations in it show their returns adjusted for this record, by n ÷ (n + {CREDIBILITY_K}).
      </p>
    </Topic>
  );
}

/** Every prediction, folded: the ones with a result first. */
function Ledger({ predictions, corrected }: { predictions: readonly StoredPrediction[]; corrected: ReadonlyMap<string, number> }) {
  const counted = predictions.filter((p) => !corrected.has(p.valuationVersionId));
  const parts = [
    { name: "Checked", rows: counted.filter((p) => p.resolution) },
    { name: "Still open", rows: counted.filter((p) => !p.resolution) },
    { name: "Not counted", rows: predictions.filter((p) => corrected.has(p.valuationVersionId)) },
  ].filter((part) => part.rows.length > 0);
  return (
    <Section title="All predictions" id="ledger">
      {parts.length === 0 ? (
        <Empty>No predictions yet. Save a valuation with a price and odds for each case.</Empty>
      ) : (
        <div className="flex flex-col gap-3">
          {parts.map((part) => (
            <Fold key={part.name} summary={`${part.name} (${part.rows.length.toLocaleString("en-AU")})`}>
              <PredictionsByCompany label={part.name} predictions={part.rows} corrected={corrected} />
            </Fold>
          ))}
        </div>
      )}
    </Section>
  );
}
