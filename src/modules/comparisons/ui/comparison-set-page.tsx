import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { comparisonsRepository } from "@/core/db/repositories/comparisons";
import { dateInTimeZone, DEFAULT_ASSESSMENT_RULES, MATERIAL_FISCAL_GAP_MONTHS, RATIO_DEFINITIONS, type AlignmentFlag, type Conclusion, type Decimal, type Dimension } from "@/core/finance";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { buildComparison, COMPARISON_METRICS, type ComparisonResult } from "../services/build-comparison";
import { loadSideBySide, SIDE_BY_SIDE_MAX } from "../services/side-by-side";
import { statementsDataSource } from "../services/statements-data-source";
import { SideBySideTable } from "./side-by-side-table";
import { deleteComparisonAction } from "./actions";
import { Notice } from "./notice";
import { requireUserDb } from "@/core/auth/require-user-db";

const DIMENSION_LABELS: Record<Dimension, string> = {
  profitability: "Profitability",
  growth: "Growth",
  "cash-flow": "Cash flow",
  "returns-on-capital": "Returns on capital",
  "balance-sheet": "Balance sheet",
  valuation: "Valuation",
  "expected-return": "Expected return",
};

export function ComparisonSetPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm">
        <Link href="/comparisons" className="underline">
          Comparisons
        </Link>
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <SetContent params={params} />
      </Suspense>
    </section>
  );
}

async function SetContent({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;
  const view = /^[0-9a-f-]{36}$/i.test(id) ? await comparisonsRepository(db, user.id).getSet(id) : null;
  if (!view) return <Notice>That comparison does not exist.</Notice>;

  const companies = view.members.map((m) => ({ securityId: m.security.id, label: `${m.exchangeCode}:${m.security.ticker}` }));
  // Figures: annual statements as reported (B6) and the finance library's ratios.
  const result = await buildComparison(companies, statementsDataSource(financialStatementsRepository(db)));
  const label = new Map(companies.map((c) => [c.securityId, c.label]));
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const shown = companies.slice(0, SIDE_BY_SIDE_MAX);
  const columns = await loadSideBySide(db, user.id, shown.map((c) => c.securityId), today);

  return (
    <div className="mt-4 flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{view.set.name}</h1>
        {view.set.purpose && <p className="mt-2 text-muted">{view.set.purpose}</p>}
      </div>

      <div>
        <h2 className="mb-2 text-lg font-semibold">Companies</h2>
        <ol aria-label="Companies" className="list-decimal pl-5 text-sm">
          {view.members.map((m, i) => (
            <li key={m.member.id}>
              {m.exchangeCode}:{m.security.ticker} <span className="text-muted">{m.security.name}</span>
              {i === 0 && <span className="text-muted"> (anchors the financial years)</span>}
            </li>
          ))}
        </ol>
      </div>

      <SideBySideTable companies={shown} columns={columns} today={today} />
      {companies.length > SIDE_BY_SIDE_MAX && (
        <p className="-mt-6 text-xs text-muted">Side by side shows the first {SIDE_BY_SIDE_MAX} companies; the financial comparison below covers all of them.</p>
      )}

      <ConclusionPanel conclusion={result.assessment.conclusion} label={label} />
      <PeriodsTable result={result} label={label} />
      {result.rows.length > 0 && <MetricsTable result={result} />}

      <form action={deleteComparisonAction}>
        <input type="hidden" name="id" value={view.set.id} />
        <button type="submit" className="rounded border border-border px-3 py-1.5 text-sm">
          Delete comparison
        </button>
      </form>
    </div>
  );
}

function ConclusionPanel({ conclusion, label }: { conclusion: Conclusion; label: Map<string, string> }) {
  return (
    <section aria-labelledby="conclusion" className="rounded border border-border p-4">
      <h2 id="conclusion" className="text-lg font-semibold">
        Conclusion <span className="ml-2 rounded border border-border px-1.5 py-0.5 text-xs font-normal">Analytical inference</span>
      </h2>
      <div role="status" className="mt-2 text-sm">
        {conclusion.kind === "strongest" && (
          <p>
            {label.get(conclusion.companyId)} is the strongest under these rules: it leads {conclusion.dimensionsLed} of the {conclusion.dimensionsCovered} areas with comparable data.
          </p>
        )}
        {conclusion.kind === "no-clear-leader" && <p>No clear leader: no company leads a majority of the {conclusion.dimensionsCovered} areas with comparable data.</p>}
        {conclusion.kind === "insufficient-evidence" && (
          <>
            <p>Not enough evidence to say which company is stronger.</p>
            <ul className="mt-1 list-disc pl-5">
              {conclusion.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </>
        )}
      </div>
      <p className="mt-3 text-xs text-muted">
        Rules: the most recent aligned financial year; a metric counts only when every company has it; a company is named only when at least {DEFAULT_ASSESSMENT_RULES.minDimensions} areas and{" "}
        {DEFAULT_ASSESSMENT_RULES.minMetrics} metrics are comparable and it leads more than half of the areas. Small differences count as ties. This is software applying fixed rules to reported figures, not advice.
      </p>
    </section>
  );
}

function flagText(flag: AlignmentFlag, label: Map<string, string>): string {
  switch (flag.kind) {
    case "fiscal-year-end-gap":
      return `${label.get(flag.companyId)}'s year ends ${flag.months} months apart (more than ${MATERIAL_FISCAL_GAP_MONTHS}), so the years only partly overlap.`;
    case "missing-period":
      return `${label.get(flag.companyId)} has no financial year stored for this period.`;
    case "different-standards":
      return `Different accounting standards: ${flag.standards.join(", ")}.`;
    case "different-currencies":
      return `Different reporting currencies: ${flag.currencies.join(", ")}. Ratios compare directly; amounts would need converting.`;
  }
}

function PeriodsTable({ result, label }: { result: ComparisonResult; label: Map<string, string> }) {
  return (
    <div>
      <h2 className="mb-2 text-lg font-semibold">Financial years compared</h2>
      {result.rows.length === 0 ? (
        <Notice>No financial statements are stored for these companies yet, so there are no years to line up.</Notice>
      ) : (
        <table aria-label="Financial years compared" className="w-full text-left text-sm">
          <thead>
            <tr>
              {result.companies.map((c) => (
                <th key={c.securityId} className="py-1 pr-4">
                  {c.label}
                </th>
              ))}
              <th className="py-1">Differences</th>
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row) => (
              <tr key={row.anchorEnd} className="border-t border-border align-top">
                {result.companies.map((c) => {
                  const p = row.periods.get(c.securityId);
                  return (
                    <td key={c.securityId} className="py-1 pr-4">
                      {p ? `${p.label} (to ${p.periodEnd}, ${p.standard}, ${p.currency})` : "—"}
                      {p?.source && <span className="block text-xs text-muted">Source: {p.source}</span>}
                    </td>
                  );
                })}
                <td className="py-1">
                  {row.flags.length === 0 ? "None" : row.flags.map((f) => <p key={JSON.stringify(f)}>{flagText(f, label)}</p>)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

const MEASURES = new Map(RATIO_DEFINITIONS.map((d) => [d.code, d.measure]));
const DEFINITIONS = new Map(RATIO_DEFINITIONS.map((d) => [d.code, d.definition]));

/** Display only: ratios as percentages to one decimal place, multiples to two places. */
function formatMetric(key: string, value: Decimal): string {
  return MEASURES.get(key) === "multiple" ? `${value.toFixed(2)}x` : `${value.times(100).toFixed(1)}%`;
}

function MetricsTable({ result }: { result: ComparisonResult }) {
  const byKey = new Map(result.assessment.dimensions.flatMap((d) => d.metrics.map((m) => [m.metric.key, m] as const)));
  return (
    <div>
      <h2 className="mb-2 text-lg font-semibold">Latest aligned year</h2>
      <p className="mb-1 text-xs text-muted">Company-reported historical figures; ratios calculated by Orion using the definitions on hover.</p>
      <p className="mb-2 text-xs text-muted">★ marks the leader on each metric; no star means the companies are within a small margin of each other or a figure is missing.</p>
      <table aria-label="Metrics" className="w-full text-left text-sm">
        <thead>
          <tr>
            <th className="py-1 pr-4">Area</th>
            <th className="py-1 pr-4">Metric</th>
            {result.companies.map((c) => (
              <th key={c.securityId} className="py-1 pr-4">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {COMPARISON_METRICS.map((m) => {
            const cmp = byKey.get(m.key);
            return (
              <tr key={m.key} className="border-t border-border">
                <td className="py-1 pr-4">{DIMENSION_LABELS[m.dimension]}</td>
                <td className="py-1 pr-4" title={DEFINITIONS.get(m.key)}>
                  {m.label} <span className="text-xs text-muted">({m.higherIsBetter ? "higher is better" : "lower is better"})</span>
                </td>
                {result.companies.map((c) => {
                  const v = result.values.get(c.securityId)?.get(m.key);
                  const leads = cmp?.leaders.includes(c.securityId);
                  return (
                    <td key={c.securityId} className={leads ? "py-1 pr-4 font-semibold" : "py-1 pr-4"} title={v && v.value === null ? v.reason : undefined}>
                      {v && v.value !== null ? formatMetric(m.key, v.value) : "—"}
                      {leads && <span aria-label="leads"> ★</span>}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
