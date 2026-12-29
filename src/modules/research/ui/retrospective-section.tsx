import { fullDate } from "@/lib/ui/dates";
import { Fold } from "@/lib/ui/kit";
import type { Db } from "@/core/db/client";
import { describeAccuracy, loadRetrospective, metricLabel, millions, signedPercent } from "../services/retrospective";
import { OutcomeForm, RecordFromStatements, RetrospectiveForm, type Choice } from "./retrospective-forms";

/**
 * Forecasts against reported results and the lessons log for one security
 * (roadmap C5, issues #97 and #98). Forecasts and results are stored apart;
 * nothing here edits a forecast.
 */
export async function RetrospectiveSection({ db, userId, securityId, currency, today, decisions }: { db: Db; userId: string; securityId: string; currency: string; today: string; decisions: readonly Choice[] }) {
  const view = await loadRetrospective(db, userId, securityId);
  const valuations: Choice[] = view.versions.map((v) => ({ id: v.versionId, label: `Valuation v${v.versionNumber} (as of ${fullDate(v.asOf)})` }));
  const decisionLabel = (id: string | null) => decisions.find((d) => d.id === id)?.label;
  const valuationLabel = (id: string | null) => valuations.find((v) => v.id === id)?.label;

  return (
    <>
      <section aria-labelledby="forecasts-vs-results" className="flex flex-col gap-3">
        <h2 id="forecasts-vs-results" className="text-lg font-semibold">
          Forecasts against results
        </h2>
        {view.versions.length === 0 && <p className="text-sm text-muted">No valuation yet. Forecasts come from saved valuations.</p>}
        {view.versions.map((v, i) => {
          const summary = describeAccuracy(v.summary);
          const table = (
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{`Valuation v${v.versionNumber} forecasts against reported results`}</caption>
              <thead className="text-muted">
                <tr>
                  <th className="py-1 pr-3 font-normal">Year</th>
                  <th className="py-1 pr-3 font-normal">Metric</th>
                  <th className="py-1 pr-3 text-right font-normal">Bear to bull</th>
                  <th className="py-1 pr-3 text-right font-normal">Base</th>
                  <th className="py-1 pr-3 text-right font-normal">Reported</th>
                  <th className="py-1 font-normal">Result</th>
                </tr>
              </thead>
              <tbody>
                {v.comparisons.map((c) => (
                  <tr key={`${c.fiscalPeriod}-${c.metric}`} className="border-t border-border">
                    <td className="py-1 pr-3">{c.fiscalPeriod}</td>
                    <td className="py-1 pr-3">{metricLabel(c.metric)}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{c.low && c.high ? `${millions(c.low)} to ${millions(c.high)}` : "—"}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{c.base ? millions(c.base) : "—"}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{c.actual ? millions(c.actual) : "—"}</td>
                    <td className="py-1 text-muted">
                      {c.reason ?? `${c.percentError ? `${signedPercent(c.percentError)} against base` : "Reported zero"}, ${c.withinRange ? "within range" : "outside range"}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          );
          return i === 0 ? (
            <div key={v.versionId} className="flex flex-col gap-2">
              <p className="text-sm">
                Valuation v{v.versionNumber} (as of {fullDate(v.asOf)}), {v.currency}. {summary ?? "No results reported yet for its forecast years."}
              </p>
              <Fold summary="Every year of the forecast">{table}</Fold>
            </div>
          ) : (
            <details key={v.versionId} className="text-sm">
              <summary className="cursor-pointer text-muted">
                Valuation v{v.versionNumber} (as of {fullDate(v.asOf)}){summary ? `: ${summary}` : ""}
              </summary>
              <div className="mt-2">{table}</div>
            </details>
          );
        })}
        <p className="text-xs text-muted">
          Reported free cash flow is operating cash flow less capital expenditure, after interest; valuation forecasts are before interest, so compare with care. A positive difference means the company did better than the base case.
        </p>
      </section>

      <section aria-labelledby="reported-results" className="flex flex-col gap-3">
        <h2 id="reported-results" className="text-lg font-semibold">
          Reported results
        </h2>
        {view.outcomes.length === 0 ? (
          <p className="text-sm text-muted">No results recorded yet.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Reported results, oldest year first</caption>
            <thead className="text-muted">
              <tr>
                <th className="py-1 pr-3 font-normal">Year</th>
                <th className="py-1 pr-3 font-normal">Metric</th>
                <th className="py-1 pr-3 text-right font-normal">Reported</th>
                <th className="py-1 font-normal">Source</th>
              </tr>
            </thead>
            <tbody>
              {view.outcomes.map((o) => (
                <tr key={o.id} className="border-t border-border align-top">
                  <td className="py-1 pr-3">{o.fiscalPeriod}</td>
                  <td className="py-1 pr-3">{metricLabel(o.metric)}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">
                    {o.currency} {millions(o.value)}
                  </td>
                  <td className="py-1 text-muted">
                    {o.source.kind === "statement" ? `Stored statements (${o.source.provider})` : o.source.url ? <a href={o.source.url} className="underline">{o.source.description}</a> : o.source.description}
                    {o.correctionReason ? ` · corrected: ${o.correctionReason}` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {view.statementProviders.length > 0 && <RecordFromStatements securityId={securityId} providers={view.statementProviders} />}
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">Type a result from a report</summary>
          <div className="mt-2">
            <OutcomeForm securityId={securityId} currency={currency} />
          </div>
        </details>
      </section>

      <section aria-labelledby="lessons" className="flex flex-col gap-3">
        <h2 id="lessons" className="text-lg font-semibold">
          What you learned
        </h2>
        {view.retrospectives.length === 0 ? (
          <p className="text-sm text-muted">Nothing written yet. Looking back at a decision is how the next one gets better.</p>
        ) : (
          <ol aria-label="Retrospectives, newest first" className="flex flex-col gap-3 text-sm">
            {view.retrospectives.map((r) => (
              <li key={r.id} className="flex flex-col gap-1 card p-4">
                <p className="text-xs text-muted">
                  {fullDate(r.writtenOn)} · {decisionLabel(r.decisionId) ?? "The company overall"}
                  {valuationLabel(r.valuationVersionId) ? ` · ${valuationLabel(r.valuationVersionId)}` : ""}
                </p>
                {r.wentRight && <p className="whitespace-pre-wrap"><span className="font-medium">Went right: </span>{r.wentRight}</p>}
                {r.wentWrong && <p className="whitespace-pre-wrap"><span className="font-medium">Went wrong: </span>{r.wentWrong}</p>}
                {r.failedAssumptions && <p className="whitespace-pre-wrap"><span className="font-medium">Assumptions that failed: </span>{r.failedAssumptions}</p>}
                <p className="whitespace-pre-wrap"><span className="font-medium">Lessons: </span>{r.lessons}</p>
              </li>
            ))}
          </ol>
        )}
        <Fold summary="Look back at a decision">
          <RetrospectiveForm securityId={securityId} today={today} decisions={decisions} valuations={valuations} />
        </Fold>
      </section>
    </>
  );
}
