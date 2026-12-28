import { comparablesVersionsRepository, type ComparablesVersion } from "@/core/db/repositories/comparables-versions";
import type { getDb } from "@/core/db/server";
import { COMPARABLE_MULTIPLES, MULTIPLE_LABELS, toDecimal, ValuationError, type ComparablesResult } from "@/core/finance";
import { runComparables, type ComparablesInputs } from "@/core/valuation/comparables-inputs";
import { loadComparablesInputs } from "../services/load-comparables";
import { saveComparablesAction } from "./actions";

type Database = ReturnType<typeof getDb>;

const fmt = (v: { toString(): string } | null | undefined, dp = 2) => (v == null ? "n/a" : toDecimal(String(v)).toFixed(dp));
const pct = (v: { toString(): string } | null | undefined) => (v == null ? "n/a" : `${toDecimal(String(v)).times(100).toFixed(1)}%`);

const EXCLUSION_TEXT: Record<string, (r: Record<string, unknown>) => string> = {
  "not-12-months": (r) => `figures cover ${String(r.months)} months, not 12`,
  "fiscal-year-end-gap": (r) => `year end is ${String(r.months)} months away from the company's`,
  "price-currency-differs": (r) => `price in ${String(r.priceCurrency)} but reports in ${String(r.reportingCurrency)}`,
};

/**
 * Comparable-company valuation beside the DCF (issue #91): a live preview from
 * the peer set, stored statements and last closes, a button to save it as an
 * immutable version, and the latest saved version.
 */
export async function ComparablesSection({ db, userId, securityId, asOf, error }: { db: Database; userId: string; securityId: string; asOf: string; error?: string }) {
  const versions = await comparablesVersionsRepository(db, userId).listVersions(securityId);
  const loaded = await loadComparablesInputs(db, userId, securityId);
  let preview: { inputs: ComparablesInputs; result: ComparablesResult } | null = null;
  let previewProblem: string | null = null;
  if ("noPeers" in loaded) previewProblem = "Choose peers above to value the company against them.";
  else if ("error" in loaded) previewProblem = loaded.error;
  else {
    try {
      preview = { inputs: loaded.inputs, result: runComparables(loaded.inputs) };
    } catch (e) {
      if (e instanceof ValuationError) previewProblem = e.message;
      else throw e;
    }
  }
  const latest = versions[0] ?? null;

  return (
    <section id="comparables" aria-labelledby="comparables-heading" className="flex flex-col gap-4">
      <h3 id="comparables-heading" className="text-lg font-semibold">
        Comparable companies
      </h3>
      {latest && <SavedSummary version={latest} />}
      {error && (
        <p role="alert" className="text-sm text-negative">
          {error}
        </p>
      )}
      {previewProblem && <p className="text-sm text-muted">{previewProblem}</p>}
      {preview && <Preview inputs={preview.inputs} result={preview.result} />}
      {preview?.result.range && (
        <form action={saveComparablesAction} className="flex max-w-2xl flex-col gap-3">
          <input type="hidden" name="securityId" value={securityId} />
          <label className="flex flex-col gap-1 text-sm">
            Valuation date
            <input type="date" name="asOf" defaultValue={asOf} required className="w-44 rounded border border-border bg-transparent px-2 py-1.5" />
          </label>
          {versions.length > 0 && (
            <label className="flex flex-col gap-1 text-sm">
              What changed since the previous comparables version
              <input name="changeSummary" required maxLength={500} className="rounded border border-border bg-transparent px-2 py-1.5" />
            </label>
          )}
          <label className="flex flex-col gap-1 text-sm">
            Notes (optional)
            <textarea name="notes" rows={2} maxLength={5000} className="rounded border border-border bg-transparent px-2 py-1.5" />
          </label>
          <button type="submit" className="self-start rounded border border-border px-3 py-1.5 text-sm">
            Save comparables version
          </button>
        </form>
      )}
      {versions.length > 0 && (
        <ul aria-label="Comparables versions" className="flex flex-col gap-1 text-sm">
          {versions.map((v) => (
            <li key={v.id}>
              v{v.versionNumber} {v.asOf}: {v.currency} {fmt(v.low)} to {fmt(v.high)}, mid {fmt(v.mid)} ({v.inputs.peers.length} peers)
              {v.changeSummary && <span className="text-muted"> ({v.changeSummary})</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SavedSummary({ version: v }: { version: ComparablesVersion }) {
  return (
    <p className="text-sm">
      Saved comparables value (v{v.versionNumber}, {v.asOf}):{" "}
      <strong>
        {v.currency} {fmt(v.mid)}
      </strong>{" "}
      per share, range {fmt(v.low)} to {fmt(v.high)} from {v.multiplesUsed} multiple{v.multiplesUsed === 1 ? "" : "s"}.
    </p>
  );
}

function Preview({ inputs, result }: { inputs: ComparablesInputs; result: ComparablesResult }) {
  const labels = new Map([[inputs.target.companyId, inputs.target.label], ...inputs.peers.map((p) => [p.companyId, p.label] as const)]);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">
        Preview from the latest annual statements ({inputs.target.fiscalPeriod} for {inputs.target.label}) and last stored prices. Analytical
        inference: multiples assume the peers are fairly priced.
      </p>
      {result.range ? (
        <p className="text-sm">
          Implied value: <strong>{`${result.currency} ${fmt(result.range.mid)}`}</strong> per share (range {fmt(result.range.low)} to {fmt(result.range.high)}, {result.range.multiplesUsed}{" "}
          multiple{result.range.multiplesUsed === 1 ? "" : "s"}).
        </p>
      ) : (
        <p className="text-sm">Not enough comparable peers for any multiple yet (each needs at least three).</p>
      )}
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <caption className="sr-only">Peer multiples and implied values</caption>
          <thead>
            <tr className="text-left">
              <th scope="col" className="pr-4">Multiple</th>
              {inputs.peers.map((p) => (
                <th key={p.companyId} scope="col" className="pr-4">{p.label}</th>
              ))}
              <th scope="col" className="pr-4">Median (quartiles)</th>
              <th scope="col" className="pr-4">{inputs.target.label}</th>
              <th scope="col" className="pr-4">Implied per share</th>
            </tr>
          </thead>
          <tbody>
            {COMPARABLE_MULTIPLES.map((m) => {
              const stats = result.statistics.find((s) => s.multiple === m)!;
              const implied = result.implied.find((i) => i.multiple === m)!;
              return (
                <tr key={m} className="border-t border-border">
                  <th scope="row" className="pr-4 text-left font-normal">{MULTIPLE_LABELS[m]}</th>
                  {inputs.peers.map((p) => {
                    const v = stats.values.find((x) => x.companyId === p.companyId);
                    const outlier = stats.outliers.some((o) => o.companyId === p.companyId);
                    return (
                      <td key={p.companyId} className="pr-4">
                        {v?.value ? `${fmt(v.value, 1)}${outlier ? " (outlier)" : ""}` : result.includedPeers.includes(p.companyId) ? "n/m" : "excluded"}
                      </td>
                    );
                  })}
                  <td className="pr-4">{stats.median ? `${fmt(stats.median, 1)} (${fmt(stats.lowerQuartile, 1)} to ${fmt(stats.upperQuartile, 1)})` : "too few"}</td>
                  <td className="pr-4">
                    {implied.targetMultiple ? fmt(implied.targetMultiple, 1) : "n/m"}
                    {implied.premiumToMedian && <span className="text-muted"> ({pct(implied.premiumToMedian)} vs median)</span>}
                  </td>
                  <td className="pr-4">{implied.mid ? `${fmt(implied.low)} / ${fmt(implied.mid)} / ${fmt(implied.high)}` : <span className="text-muted">{implied.reason}</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">n/m: not meaningful (missing, zero or negative figure). Implied per share: lower quartile / median / upper quartile.</p>
      {(result.excludedPeers.length > 0 || inputs.unavailable.length > 0) && (
        <ul aria-label="Peers not used" className="text-sm">
          {result.excludedPeers.map((e) => (
            <li key={e.companyId}>
              {labels.get(e.companyId)} not used: {EXCLUSION_TEXT[e.reason.kind]!(e.reason as unknown as Record<string, unknown>)}.
            </li>
          ))}
          {inputs.unavailable.map((u) => (
            <li key={u.label}>
              {u.label} not used: {u.reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
