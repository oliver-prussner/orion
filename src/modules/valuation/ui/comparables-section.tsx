import { fullDate } from "@/lib/ui/dates";
import { comparablesVersionsRepository, type ComparablesVersion } from "@/core/db/repositories/comparables-versions";
import type { getDb } from "@/core/db/server";
import { COMPARABLE_MULTIPLES, MULTIPLE_LABELS, toDecimal, ValuationError, type ComparablesResult } from "@/core/finance";
import { Section } from "@/lib/ui/kit";
import { PhoneTable } from "@/lib/ui/phone-table";
import { runComparables, type ComparablesInputs } from "@/core/valuation/comparables-inputs";
import { loadComparablesInputs } from "../services/load-comparables";
import { saveComparablesAction } from "./actions";
import { shareText } from "./format";
import { INPUT } from "./styles";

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
  // Claude's comparisons use companies Orion does not follow, so there is no live one to show in their place (D-199).
  const shown = preview ? null : latest;

  return (
    <div id="comparables" className="scroll-mt-4">
      <Section title="Comparable companies">
        <div className="flex flex-col gap-4 text-[0.9375rem]">
          {error && (
            <p role="alert" className="text-negative">
              {error}
            </p>
          )}
          {previewProblem && !shown && <p className="text-muted">{previewProblem}</p>}
          {shown && (
            <>
              <p>
                {shown.inputs.madeBy === "claude" ? "Claude compared it" : "Compared"} with {shown.inputs.peers.length} companies on {fullDate(shown.asOf)}. It shows what the market paid for similar companies that day, not what this one is
                worth.
              </p>
              {shown.notes && <p>{shown.notes}</p>}
              <Preview inputs={shown.inputs} result={runComparables(shown.inputs)} />
              <PeerReasons inputs={shown.inputs} />
            </>
          )}
          {preview && <Preview inputs={preview.inputs} result={preview.result} />}
          {latest && preview && <SavedSummary version={latest} />}
          {versions.length > 1 && (
            <ul aria-label="Comparables versions" className="card divide-y divide-border px-4">
              {versions.map((v) => (
                <VersionLine key={v.id} version={v} />
              ))}
            </ul>
          )}
          {preview?.result.range && (
            <details className="card px-4" open={versions.length === 0}>
              <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-accent">Save this comparison</summary>
              <form action={saveComparablesAction} className="flex max-w-2xl flex-col gap-4 pt-1 pb-4">
                <input type="hidden" name="securityId" value={securityId} />
                <label className="flex flex-col gap-1 text-sm">
                  Valuation date
                  <input type="date" name="asOf" defaultValue={asOf} required className={INPUT} />
                </label>
                {versions.length > 0 && (
                  <label className="flex flex-col gap-1 text-sm">
                    What changed since the previous comparables version
                    <input name="changeSummary" required maxLength={500} className={INPUT} />
                  </label>
                )}
                <label className="flex flex-col gap-1 text-sm">
                  Notes (optional)
                  <textarea name="notes" rows={2} maxLength={5000} className={INPUT} />
                </label>
                <button type="submit" className="btn-primary self-start">
                  Save comparables version
                </button>
              </form>
            </details>
          )}
        </div>
      </Section>
    </div>
  );
}

function VersionLine({ version: v }: { version: ComparablesVersion }) {
  return (
    <li className="flex items-start justify-between gap-3 py-3 leading-snug">
      <span>
        <span className="font-semibold">Version {v.versionNumber}</span>
        <span className="mt-0.5 block text-[0.84375rem] text-muted">
          {fullDate(v.asOf)}, {v.inputs.peers.length} peers{v.changeSummary && `. ${v.changeSummary}`}
        </span>
      </span>
      <span className="shrink-0 text-right tabular-nums">
        <span className="font-semibold">{shareText(v.mid, v.currency)}</span>
        <span className="mt-0.5 block text-[0.84375rem] text-muted">
          {fmt(v.low)} to {fmt(v.high)}
        </span>
      </span>
    </li>
  );
}

function SavedSummary({ version: v }: { version: ComparablesVersion }) {
  return (
    <p>
      Last saved (version {v.versionNumber}, {fullDate(v.asOf)}): <strong>{shareText(v.mid, v.currency)}</strong> a share, from {fmt(v.low)} to {fmt(v.high)}, using {v.multiplesUsed} measure
      {v.multiplesUsed === 1 ? "" : "s"} and {v.inputs.peers.length} peers.
    </p>
  );
}

function Preview({ inputs, result }: { inputs: ComparablesInputs; result: ComparablesResult }) {
  const labels = new Map([[inputs.target.companyId, inputs.target.label], ...inputs.peers.map((p) => [p.companyId, p.label] as const)]);
  const rows = COMPARABLE_MULTIPLES.map((m) => {
    const stats = result.statistics.find((s) => s.multiple === m)!;
    return { m, stats, implied: result.implied.find((i) => i.multiple === m)! };
  });
  return (
    <>
      <div className="card p-4">
        {result.range ? (
          <>
            <p className="text-muted">If it were priced like its peers</p>
            <p className="mt-0.5 text-[2rem] leading-tight font-bold tracking-tight tabular-nums">{shareText(result.range.mid, result.currency)}</p>
            <p className="mt-0.5 text-muted">
              From {fmt(result.range.low)} to {fmt(result.range.high)}, using {result.range.multiplesUsed} measure{result.range.multiplesUsed === 1 ? "" : "s"}.
            </p>
          </>
        ) : (
          <p>Not enough comparable peers for any measure yet (each needs at least three).</p>
        )}
      </div>
      <PhoneTable
        label="Implied value by multiple"
        columns={["Measure", inputs.target.label.split(":").at(-1)!, "Peers", "Worth"]}
        rows={rows.map(({ m, stats, implied }) => ({
          id: m,
          cells: [
            <span key="name">
              {MULTIPLE_LABELS[m]}
              <span className="block font-normal whitespace-normal text-muted">
                {implied.premiumToMedian ? `${pct(toDecimal(String(implied.premiumToMedian)).abs())} ${toDecimal(String(implied.premiumToMedian)).isNegative() ? "below" : "above"} peers` : implied.reason}
              </span>
            </span>,
            implied.targetMultiple ? fmt(implied.targetMultiple, 1) : "none", stats.median ? fmt(stats.median, 1) : "too few", implied.mid ? fmt(implied.mid) : "none",
          ],
          detail: <PeerFigures inputs={inputs} result={result} multiple={m} />,
        }))}
      />
      <p className="text-sm text-muted">Tap a measure to see each peer.</p>
      {(result.excludedPeers.length > 0 || inputs.unavailable.length > 0) && (
        <ul aria-label="Peers not used" className="flex flex-col gap-1.5">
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
      <p className="text-sm text-muted">
        {inputs.madeBy === "claude"
          ? `From SEC filings, twelve months to ${fullDate(inputs.target.periodEnd)} for ${inputs.target.label}, and prices of ${fullDate(inputs.target.priceDate ?? inputs.target.periodEnd)}.`
          : `From the latest annual statements (${inputs.target.fiscalPeriod} for ${inputs.target.label}) and last stored prices.`}{" "}
        It assumes the peers are fairly priced.
      </p>
    </>
  );
}

function PeerReasons({ inputs }: { inputs: ComparablesInputs }) {
  return (
    <details className="card px-4">
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-accent">Why these companies</summary>
      <dl className="flex flex-col gap-3 pb-4">
        {inputs.peers.map((p) => (
          <div key={p.companyId}>
            <dt className="font-semibold">{p.label}</dt>
            <dd className="text-muted">{p.reason}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/** One measure, peer by peer. */
function PeerFigures({ inputs, result, multiple }: { inputs: ComparablesInputs; result: ComparablesResult; multiple: (typeof COMPARABLE_MULTIPLES)[number] }) {
  const stats = result.statistics.find((s) => s.multiple === multiple)!;
  const implied = result.implied.find((i) => i.multiple === multiple)!;
  const lines: [string, string][] = inputs.peers.map((p) => {
    const v = stats.values.find((x) => x.companyId === p.companyId);
    const outlier = stats.outliers.some((o) => o.companyId === p.companyId);
    return [p.label, v?.value ? `${fmt(v.value, 1)}${outlier ? " (outlier)" : ""}` : result.includedPeers.includes(p.companyId) ? "no meaningful figure" : "not used"];
  });
  if (stats.median) lines.push(["Middle half of peers", `${fmt(stats.lowerQuartile, 1)} to ${fmt(stats.upperQuartile, 1)}`]);
  if (implied.mid) lines.push(["Worth a share", `${fmt(implied.low)} to ${fmt(implied.high)}`]);
  return (
    <dl>
      {lines.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-4 py-1">
          <dt className="text-muted">{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
