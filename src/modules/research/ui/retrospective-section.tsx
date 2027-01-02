import { fullDate } from "@/lib/ui/dates";
import { Fold, Topic } from "@/lib/ui/kit";
import { PhoneTable } from "@/lib/ui/phone-table";
import type { Db } from "@/core/db/client";
import { describeAccuracy, loadRetrospective, metricLabel, millions, signedPercent } from "../services/retrospective";
import { OutcomeForm, RecordFromStatements, RetrospectiveForm, type Choice } from "./retrospective-forms";

/** Words in a table of figures: they wrap, and read from the left. */
const WORDS = "block min-w-44 text-left font-sans whitespace-normal";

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
      <Topic
        id="forecasts-vs-results"
        title="Forecasts against results"
        answer={view.versions.length === 0 ? "No valuation yet" : (describeAccuracy(view.versions[0]!.summary) ?? "No results reported yet for the years forecast")}
      >
        {view.versions.length === 0 && <p className="text-sm text-muted">No valuation yet. Forecasts come from saved valuations.</p>}
        {view.versions.map((v, i) => {
          const summary = describeAccuracy(v.summary);
          const table = (
            <PhoneTable
              label={`Valuation v${v.versionNumber} forecasts against reported results`}
              columns={["Forecast", "Most likely", "Bad to good", "Reported", "Result"]}
              rows={v.comparisons.map((c) => ({
                id: `${c.fiscalPeriod}-${c.metric}`,
                cells: [
                  <YearAndFigure key="name" year={c.fiscalPeriod} figure={metricLabel(c.metric)} />,
                  c.base ? millions(c.base) : "—",
                  c.low && c.high ? `${millions(c.low)} to ${millions(c.high)}` : "—",
                  c.actual ? millions(c.actual) : "—",
                  <span key="result" className={WORDS}>
                    {c.reason ?? `${c.percentError ? `${signedPercent(c.percentError)} against base` : "Reported zero"}, ${c.withinRange ? "within range" : "outside range"}`}
                  </span>,
                ],
              }))}
            />
          );
          return i === 0 ? (
            <div key={v.versionId} className="flex flex-col gap-2">
              <p className="text-sm">
                From valuation v{v.versionNumber}, as of {fullDate(v.asOf)}, in {v.currency}.
              </p>
              <Fold summary="Every year of the forecast">{table}</Fold>
            </div>
          ) : (
            <details key={v.versionId} className="text-sm">
              <summary className="flex min-h-11 cursor-pointer items-center text-muted">
                Valuation v{v.versionNumber} (as of {fullDate(v.asOf)}){summary ? `: ${summary}` : ""}
              </summary>
              <div className="mt-2">{table}</div>
            </details>
          );
        })}
        <p className="text-xs text-muted">
          Reported free cash flow is operating cash flow less capital expenditure (software, development and mines included), after interest; valuation forecasts are before interest, so compare with care. A positive difference means the company did better than the most likely case.
        </p>
      </Topic>

      <Topic id="reported-results" title="Reported results" answer={view.outcomes.length === 0 ? "None recorded yet" : `${view.outcomes.length} recorded, up to ${view.outcomes.at(-1)!.fiscalPeriod}`}>
        {view.outcomes.length === 0 ? (
          <p className="text-sm text-muted">No results recorded yet. Orion fills these in by itself once it holds the accounts for a year your valuation forecast.</p>
        ) : (
          <PhoneTable
            label="Reported results, oldest year first"
            columns={["Result", "Reported", "Source"]}
            rows={view.outcomes.map((o) => ({
              id: o.id,
              cells: [
                <YearAndFigure key="name" year={o.fiscalPeriod} figure={metricLabel(o.metric)} />,
                `${o.currency} ${millions(o.value)}`,
                <span key="source" className={WORDS}>
                  {o.source.kind === "statement" ? `Stored statements (${o.source.provider})` : o.source.url ? <a href={o.source.url} className="underline">{o.source.description}</a> : o.source.description}
                  {o.correctionReason ? ` · corrected: ${o.correctionReason}` : ""}
                </span>,
              ],
            }))}
          />
        )}
        {view.statementProviders.length > 0 && <RecordFromStatements securityId={securityId} providers={view.statementProviders} />}
        <Fold summary="Type a result from a report">
          <OutcomeForm securityId={securityId} currency={currency} />
        </Fold>
      </Topic>

      <Topic id="lessons" title="What you learned" answer={view.retrospectives.length === 0 ? "Nothing written yet" : `${view.retrospectives.length} written, latest ${fullDate(view.retrospectives[0]!.writtenOn)}`}>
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
      </Topic>
    </>
  );
}

/** The figure on one line with its year above it, so a row stays two lines on a phone. */
function YearAndFigure({ year, figure }: { year: string; figure: string }) {
  return (
    <>
      <span className="block text-xs font-normal text-muted">{year}</span> <span className="block whitespace-nowrap">{figure}</span>
    </>
  );
}
