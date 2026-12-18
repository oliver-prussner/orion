import { outcomesRepository } from "@/core/db/repositories/outcomes";
import type { getDb } from "@/core/db/server";
import { toDecimal } from "@/core/finance";
import { OUTCOME_METRIC_LABELS, OUTCOME_METRICS } from "@/core/valuation/outcomes";
import { recordManualOutcomeAction, recordOutcomesFromStatementsAction } from "./actions";

type Database = ReturnType<typeof getDb>;
const millions = (v: { toString(): string }) => toDecimal(String(v)).dividedBy(1_000_000).toFixed(1);

/**
 * Reported results (issue #97), stored apart from the forecasts they will be
 * compared with. Drawn from stored statements or typed in with a source.
 */
export async function ResultsSection({ db, userId, securityId, currency, notice }: { db: Database; userId: string; securityId: string; currency: string; notice?: string }) {
  const current = await outcomesRepository(db, userId).current(securityId);
  const periods = [...new Map(current.map((o) => [o.fiscalPeriod, o.periodEnd])).entries()];
  return (
    <section id="results" aria-labelledby="results-heading" className="flex flex-col gap-3">
      <h3 id="results-heading" className="text-lg font-semibold">
        Reported results
      </h3>
      <p className="text-sm text-muted">Actual results are kept apart from forecasts, so neither is changed to fit the other. Amounts in millions.</p>
      {notice && (
        <p role="alert" className="text-sm">
          {notice}
        </p>
      )}
      {periods.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <caption className="sr-only">Reported results by year</caption>
            <thead>
              <tr className="text-left">
                <th scope="col" className="pr-4">Year</th>
                {OUTCOME_METRICS.map((m) => (
                  <th key={m} scope="col" className="pr-4">{OUTCOME_METRIC_LABELS[m]}</th>
                ))}
                <th scope="col" className="pr-4">Source</th>
              </tr>
            </thead>
            <tbody>
              {periods.map(([period, end]) => {
                const row = current.filter((o) => o.fiscalPeriod === period);
                return (
                  <tr key={period} className="border-t border-border">
                    <th scope="row" className="pr-4 text-left font-normal">
                      {period} <span className="text-muted">({end})</span>
                    </th>
                    {OUTCOME_METRICS.map((m) => {
                      const o = row.find((x) => x.metric === m);
                      return <td key={m} className="pr-4">{o ? `${o.currency} ${millions(o.value)}` : "n/a"}</td>;
                    })}
                    <td className="pr-4 text-muted">{[...new Set(row.map((o) => o.sourceDetail))].join("; ")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted">No results recorded yet.</p>
      )}
      <form action={recordOutcomesFromStatementsAction}>
        <input type="hidden" name="securityId" value={securityId} />
        <button type="submit" className="rounded border border-border px-3 py-1.5 text-sm">
          Record results from stored statements
        </button>
      </form>
      <details>
        <summary className="cursor-pointer text-sm underline">Enter a result by hand</summary>
        <form action={recordManualOutcomeAction} className="mt-3 flex flex-wrap items-end gap-3 text-sm">
          <input type="hidden" name="securityId" value={securityId} />
          <label className="flex flex-col gap-1">
            Year label
            <input name="fiscalPeriod" required maxLength={20} placeholder="FY2026" className="w-24 rounded border border-border bg-transparent px-2 py-1.5" />
          </label>
          <label className="flex flex-col gap-1">
            Year end
            <input type="date" name="periodEnd" required className="rounded border border-border bg-transparent px-2 py-1.5" />
          </label>
          <label className="flex flex-col gap-1">
            Measure
            <select name="metric" className="rounded border border-border bg-transparent px-2 py-1.5">
              {OUTCOME_METRICS.map((m) => (
                <option key={m} value={m}>
                  {OUTCOME_METRIC_LABELS[m]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Amount ({currency} millions)
            <input name="valueMillions" required inputMode="decimal" className="w-28 rounded border border-border bg-transparent px-2 py-1.5" />
          </label>
          <input type="hidden" name="resultCurrency" value={currency} />
          <label className="flex flex-col gap-1">
            Source
            <input name="sourceDetail" required maxLength={300} placeholder="Annual report, page 4" className="w-56 rounded border border-border bg-transparent px-2 py-1.5" />
          </label>
          <button type="submit" className="rounded border border-border px-3 py-1.5">
            Record result
          </button>
        </form>
      </details>
    </section>
  );
}
