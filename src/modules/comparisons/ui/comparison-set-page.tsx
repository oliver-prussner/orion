import { connection } from "next/server";
import { Suspense } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import { comparisonsRepository } from "@/core/db/repositories/comparisons";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { dateInTimeZone, DEFAULT_ASSESSMENT_RULES, MATERIAL_FISCAL_GAP_MONTHS, RATIO_DEFINITIONS, signedPercent, type AlignmentFlag, type ComparisonAssessment, type Decimal, type Dimension } from "@/core/finance";
import { companyHref } from "@/lib/company-links";
import { shortDate } from "@/lib/ui/dates";
import { BackLink, Empty, Fold, LinkRow, List, PageTitle, Section } from "@/lib/ui/kit";
import { CompanyGlide } from "@/lib/ui/company-glide";
import { Glide } from "@/lib/ui/glide";
import { PhoneTable } from "@/lib/ui/phone-table";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { buildComparison, COMPARISON_METRICS, type ComparisonResult } from "../services/build-comparison";
import { bestExpected, loadSideBySide, SIDE_BY_SIDE_MAX } from "../services/side-by-side";
import { statementsDataSource } from "../services/statements-data-source";
import { deleteComparisonAction } from "./actions";
import { SideBySideTable } from "./side-by-side-table";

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
    <div className="page">
      <Suspense
        fallback={<LoadingScreen parts={["title", "figure", "heading", "bars"]} className="flex flex-col gap-7" />}
      >
        <SetContent params={params} />
      </Suspense>
    </div>
  );
}

function Problem({ children }: { children: string }) {
  return (
    <>
      <BackLink href="/comparisons" label="Compare" />
      <Empty>{children}</Empty>
    </>
  );
}

async function SetContent({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Problem>{ctx.message}</Problem>;
  const { db, user } = ctx;
  const view = /^[0-9a-f-]{36}$/i.test(id) ? await comparisonsRepository(db, user.id).getSet(id) : null;
  if (!view) return <Problem>That comparison does not exist.</Problem>;

  const companies = view.members.map((m) => ({ securityId: m.security.id, label: `${m.exchangeCode}:${m.security.ticker}`, short: m.security.ticker, name: m.security.name }));
  // Figures: annual statements as reported (B6) and the finance library's ratios.
  const result = await buildComparison(companies, statementsDataSource(financialStatementsRepository(db)));
  const label = new Map(companies.map((c) => [c.securityId, c.label]));
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const shown = companies.slice(0, SIDE_BY_SIDE_MAX);
  const columns = await loadSideBySide(db, user.id, shown.map((c) => c.securityId), today);

  return (
    <div className="flex flex-col gap-7">
      <PageTitle title={<Glide name={`comparison-${view.set.id}`}>{view.set.name}</Glide>} back={{ href: "/comparisons", label: "Compare" }}>
        {view.set.purpose}
      </PageTitle>
      <ConclusionCard assessment={result.assessment} companies={companies} best={bestExpected(columns)} />
      <Section title="Side by side">
        <SideBySideTable companies={shown} columns={columns} today={today} />
        {companies.length > SIDE_BY_SIDE_MAX && <p className="mt-2 text-sm text-muted">This table has the first {SIDE_BY_SIDE_MAX} companies; the reported figures below have all of them.</p>}
      </Section>
      {result.rows.length > 0 && <Metrics result={result} short={new Map(companies.map((c) => [c.securityId, c.short]))} />}
      <Section title="Companies">
        <List label="Companies">
          {companies.map((c, i) => (
            <LinkRow key={c.securityId} href={companyHref(c.securityId)} title={<CompanyGlide id={c.securityId} part="name" text={c.name} />} detail={`${c.label}${i === 0 ? ", sets the financial years" : ""}`} />
          ))}
        </List>
      </Section>
      <Fold summary="Financial years compared">
        <Periods result={result} label={label} />
      </Fold>
      <Fold summary="Delete this comparison">
        <p className="mb-3">The companies and everything stored about them stay in Orion.</p>
        <form action={deleteComparisonAction}>
          <input type="hidden" name="id" value={view.set.id} />
          <button type="submit" className="min-h-11 rounded-lg border border-border-strong px-4 font-semibold text-negative">
            Delete comparison
          </button>
        </form>
      </Fold>
    </div>
  );
}

interface Named {
  readonly securityId: string;
  readonly name: string;
}

function ConclusionCard({ assessment, companies, best }: { assessment: ComparisonAssessment; companies: readonly Named[]; best: ReturnType<typeof bestExpected> }) {
  const c = assessment.conclusion;
  return (
    <section aria-label="Conclusion" className="card p-4 text-[0.9375rem]">
      <div role="status">
        {c.kind === "strongest" && (
          <>
            <p className="text-sm text-muted">The figures favour</p>
            <p className="mt-0.5 text-[1.375rem] leading-snug font-semibold">{companies.find((x) => x.securityId === c.companyId)?.name}</p>
            <p className="mt-1">
              It leads {c.dimensionsLed} of the {c.dimensionsCovered} areas that can be compared.
            </p>
          </>
        )}
        {c.kind === "no-clear-leader" && (
          <>
            <p className="text-[1.375rem] leading-snug font-semibold">No clear leader</p>
            <p className="mt-1">No company leads most of the {c.dimensionsCovered} areas that can be compared.</p>
          </>
        )}
        {c.kind === "insufficient-evidence" && (
          <>
            <p className="text-[1.375rem] leading-snug font-semibold">Not enough evidence yet</p>
            {c.reasons.map((r) => (
              <p key={r} className="mt-1">
                {r}
              </p>
            ))}
          </>
        )}
      </div>
      {best && (
        <p className="mt-3">
          At the latest prices, your valuations expect the most from {companies.find((x) => x.securityId === best.securityId)?.name}: {signedPercent(best.expectedReturn, 1).replace("+", "")} a year.
          {c.kind === "strongest" && c.companyId !== best.securityId && " So the stronger business is not the one expected to return more."}
        </p>
      )}
      {c.kind !== "insufficient-evidence" && <AreasLed assessment={assessment} companies={companies} />}
      <details className="mt-2">
        <summary className="flex min-h-11 items-center font-semibold">How Orion decides</summary>
        <p className="text-sm text-muted">
          It uses the most recent year they share, and a metric counts only when every company has it. A company is named only when at least {DEFAULT_ASSESSMENT_RULES.minDimensions} areas and{" "}
          {DEFAULT_ASSESSMENT_RULES.minMetrics} metrics can be compared and it leads more than half of the areas. Small differences count as ties. This is Orion applying fixed rules to
          reported figures, not advice.
        </p>
      </details>
    </section>
  );
}

/** Each company with the areas it leads, most first: one block for every area they can be compared on. */
function AreasLed({ assessment, companies }: { assessment: ComparisonAssessment; companies: readonly Named[] }) {
  const covered = assessment.dimensions.filter((d) => d.comparableMetrics > 0);
  if (covered.length === 0) return null;
  const rows = companies
    .map((c) => ({ ...c, led: covered.filter((d) => d.leader === c.securityId).map((d) => DIMENSION_LABELS[d.dimension]) }))
    .sort((a, b) => b.led.length - a.led.length);
  const most = rows[0]!.led.length;
  const tied = covered.filter((d) => d.leader === null).map((d) => DIMENSION_LABELS[d.dimension]);
  return (
    <div className="mt-4 border-t border-border pt-4">
      <ul aria-label="Areas each company leads" className="flex flex-col gap-4">
        {rows.map((r) => (
          <li key={r.securityId}>
            <p className="flex items-baseline justify-between gap-4">
              <span className="min-w-0 font-semibold">{r.name}</span>
              <span className="shrink-0 text-sm text-muted">
                <span className="figure text-foreground">{r.led.length}</span> of {covered.length}
              </span>
            </p>
            <div aria-hidden data-motion="grow" className="mt-2 flex h-2 gap-0.5 overflow-hidden rounded-sm">
              {covered.map((d, i) => (
                <span key={d.dimension} className={`flex-1 ${i >= r.led.length ? "bg-surface" : r.led.length === most ? "bg-positive" : "bg-muted"}`} />
              ))}
            </div>
            <p className="mt-1.5 text-sm text-muted">{r.led.length > 0 ? sentence(r.led) : "Leads none of them."}</p>
          </li>
        ))}
      </ul>
      {tied.length > 0 && <p className="mt-4 text-sm text-muted">Too close to call: {tied.join(", ").toLowerCase()}.</p>}
    </div>
  );
}

const sentence = (areas: readonly string[]) => `${areas[0]}${areas.slice(1).map((a) => `, ${a.toLowerCase()}`).join("")}.`;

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

function Periods({ result, label }: { result: ComparisonResult; label: Map<string, string> }) {
  if (result.rows.length === 0) return <p>No financial statements are stored for these companies yet, so there are no years to line up.</p>;
  return (
    <ol aria-label="Financial years compared" className="flex flex-col divide-y divide-border">
      {result.rows.map((row) => (
        <li key={row.anchorEnd} className="py-3 first:pt-0">
          <dl className="flex flex-col gap-2">
            {result.companies.map((c) => {
              const p = row.periods.get(c.securityId);
              return (
                <div key={c.securityId}>
                  <dt className="font-semibold">
                    {c.label}: {p ? p.label : "no year stored"}
                  </dt>
                  {p && (
                    <dd className="text-sm text-muted">
                      To {shortDate(p.periodEnd)} {p.periodEnd.slice(0, 4)}, {p.standard}, {p.currency}.{p.source && ` From ${p.source}.`}
                    </dd>
                  )}
                </div>
              );
            })}
          </dl>
          {row.flags.map((f) => (
            <p key={JSON.stringify(f)} className="mt-2">
              {flagText(f, label)}
            </p>
          ))}
        </li>
      ))}
    </ol>
  );
}

const MEASURES = new Map(RATIO_DEFINITIONS.map((d) => [d.code, d.measure]));
const DEFINITIONS = new Map(RATIO_DEFINITIONS.map((d) => [d.code, d.definition]));

/** Display only: ratios as percentages to one decimal place, multiples to two places. */
function formatMetric(key: string, value: Decimal): string {
  return MEASURES.get(key) === "multiple" ? `${value.toFixed(2)}x` : `${value.times(100).toFixed(1)}%`;
}

function Metrics({ result, short }: { result: ComparisonResult; short: Map<string, string> }) {
  const byKey = new Map(result.assessment.dimensions.flatMap((d) => d.metrics.map((m) => [m.metric.key, m] as const)));
  return (
    <Section title="Latest year they share">
      <PhoneTable
        label="Metrics"
        columns={["Metric", ...result.companies.map((c) => short.get(c.securityId) ?? c.label)]}
        rows={COMPARISON_METRICS.map((m) => {
          const leaders = byKey.get(m.key)?.leaders ?? [];
          const missing = result.companies.flatMap((c) => {
            const v = result.values.get(c.securityId)?.get(m.key);
            return v && v.value === null ? [`${short.get(c.securityId)}: ${v.reason}`] : [];
          });
          return {
            id: m.key,
            cells: [
              m.label,
              ...result.companies.map((c) => {
                const v = result.values.get(c.securityId)?.get(m.key);
                if (!v || v.value === null) return "none";
                return leaders.includes(c.securityId) ? (
                  <strong key={c.securityId} data-leads className="text-positive">
                    {formatMetric(m.key, v.value)}
                    <span className="sr-only"> leads</span>
                  </strong>
                ) : (
                  formatMetric(m.key, v.value)
                );
              }),
            ],
            detail: (
              <>
                <p>
                  {DIMENSION_LABELS[m.dimension]}; {m.higherIsBetter ? "higher is better" : "lower is better"}. {DEFINITIONS.get(m.key)}
                </p>
                {missing.map((line) => (
                  <p key={line} className="mt-1 text-muted">
                    {line}
                  </p>
                ))}
              </>
            ),
          };
        })}
      />
      <p className="mt-2.5 text-sm text-muted">Green leads on that metric. No green means they are too close to call, or a figure is missing. Tap a metric to see what it measures. Reported by the companies; ratios worked out by Orion.</p>
    </Section>
  );
}
