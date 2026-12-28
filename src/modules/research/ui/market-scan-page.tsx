import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { dateInTimeZone, type Decimal, type RatioDefinition } from "@/core/finance";
import { MAX_SCREEN_CRITERIA, parseCriterion, ScreenError, type CriterionResult, type ScreenCriterion, type ScreenValue } from "@/core/research/discovery";
import { orionExchange } from "@/core/research/universe";
import { loadMarketScan, MARKET_SCAN_DEFINITIONS, type MarketScanRow } from "../services/market-scan";
import { spotFromMarketScanAction } from "./market-scan-actions";
import { requireUserDb } from "@/core/auth/require-user-db";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const all = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const FORM_ROWS = 4;
const RESULT_LIMIT = 100;

/** The US market scan (issue #203): Orion's screens over every US filer, from SEC's free figures. */
export function MarketScanPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="mx-auto max-w-6xl px-6 py-10">
      <p className="text-sm">
        <Link href="/research/discover" className="underline">
          Discover
        </Link>
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">US market scan</h1>
      <p className="mt-2 max-w-3xl text-muted">
        Screens over every company that files with the SEC, not only the ones Orion already follows. Figures come from SEC&apos;s free data for the last complete calendar year and the year
        before, and Orion computes the ratios. A company passes when it meets every criterion. Passing a screen is a reason to research a company, not a reason to buy it: add the ones worth
        a closer look to the idea pipeline.
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <MarketScanContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

const fieldOf = (code: string): RatioDefinition | undefined => MARKET_SCAN_DEFINITIONS.find((f) => f.code === code);

function format(d: Decimal, field: RatioDefinition | undefined): string {
  if (field?.measure === "ratio") return `${d.times(100).toFixed(1)}%`;
  if (field?.measure === "multiple") return `${d.toFixed(2)}x`;
  if (field?.measure === "money") return `US$${d.dividedBy(1_000_000).toFixed(0)}m`;
  return d.toFixed(2);
}

function show(value: ScreenValue, field: RatioDefinition | undefined): string {
  return value.value === null ? value.reason : format(value.value, field);
}

const ruleText = (c: ScreenCriterion) => `${fieldOf(c.field)?.label} ${c.operator === "at_least" ? "at least" : "at most"} ${format(c.threshold, fieldOf(c.field))}`;

/** The reason recorded when a company is added to the idea pipeline: the screen and its values. */
function spotReason(year: number, results: readonly CriterionResult[]): string {
  const parts = results.map((r) => `${ruleText(r.criterion)}: ${show(r.value, fieldOf(r.criterion.field))}`);
  return `Passed the US market scan on CY${year} figures. ${parts.join("; ")}.`;
}

async function MarketScanContent({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <p className="mt-8 text-sm text-muted">{ctx.message}</p>;
  const { db } = ctx;
  const params = await searchParams;
  const fields = all(params.field);
  const operators = all(params.op);
  const thresholds = all(params.min);
  const criteria: ScreenCriterion[] = [];
  const problems: string[] = [];
  for (let i = 0; i < Math.min(fields.length, MAX_SCREEN_CRITERIA); i++) {
    const field = fields[i]!;
    const threshold = (thresholds[i] ?? "").trim();
    if (!field || threshold === "") continue;
    try {
      const c = parseCriterion(`${field}:${operators[i] ?? "at_least"}:${threshold}`);
      if (!fieldOf(c.field)) throw new ScreenError(`Unknown field "${c.field}".`);
      criteria.push(c);
    } catch (e) {
      problems.push(e instanceof ScreenError ? e.message : "That criterion could not be read.");
    }
  }
  const spotted = all(params.spotted)[0];
  const error = all(params.error)[0];
  const query = new URLSearchParams();
  for (const c of criteria) {
    query.append("field", c.field);
    query.append("op", c.operator);
    query.append("min", c.threshold.toString());
  }
  const back = `/research/discover/market${query.size ? `?${query}` : ""}`;

  const scan = await loadMarketScan(db, dateInTimeZone(new Date(), "Australia/Sydney"), criteria);
  const passing = scan.rows.filter((r) => r.result.passedAll);

  return (
    <div className="mt-8 flex flex-col gap-8">
      <p className="text-sm">
        {scan.companyCount === 0
          ? "No SEC figures are stored yet. The monthly sync (first Saturday of each month) loads them."
          : `${scan.companyCount} companies with figures for CY${scan.year - 1} and CY${scan.year}, last refreshed ${scan.lastRefreshed?.toISOString().slice(0, 10) ?? "never"}.`}
        {scan.unlistedCount === null
          ? scan.companyCount > 0 && " Their stock codes are not loaded yet, so the list includes loan trusts and other filers you cannot buy."
          : scan.unlistedCount > 0 && ` Another ${scan.unlistedCount} filers that do not trade on NASDAQ or NYSE, such as loan trusts, are left out.`}
      </p>
      {spotted && (
        <p role="status" className="text-sm">
          Added {spotted} to the idea pipeline as spotted. <Link href="/research/discover" className="underline">See the pipeline</Link>.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}

      <section aria-labelledby="scan-form">
        <h2 id="scan-form" className="text-lg font-semibold">
          Criteria
        </h2>
        <form action="/research/discover/market" className="mt-3 flex flex-col gap-3 text-sm">
          {Array.from({ length: FORM_ROWS }, (_, i) => (
            <fieldset key={i} className="flex flex-wrap items-end gap-2">
              <legend className="sr-only">Criterion {i + 1}</legend>
              <label className="flex flex-col gap-1">
                Field {i + 1}
                <select name="field" defaultValue={criteria[i]?.field ?? ""} className="rounded border border-border bg-transparent px-2 py-1.5">
                  <option value="">None</option>
                  {MARKET_SCAN_DEFINITIONS.map((f) => (
                    <option key={f.code} value={f.code}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                Rule {i + 1}
                <select name="op" defaultValue={criteria[i]?.operator ?? "at_least"} className="rounded border border-border bg-transparent px-2 py-1.5">
                  <option value="at_least">at least</option>
                  <option value="at_most">at most</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                Threshold {i + 1}
                <input name="min" inputMode="decimal" defaultValue={criteria[i]?.threshold.toString() ?? ""} maxLength={20} className="w-32 rounded border border-border bg-transparent px-2 py-1.5" />
              </label>
            </fieldset>
          ))}
          <p className="text-muted">Percentages as fractions: 0.15 means 15%. Money in US dollars: 100000000 means US$100m. Multiples as plain numbers.</p>
          <div>
            <button type="submit" className="rounded border border-border px-3 py-1.5">
              Run scan
            </button>
          </div>
        </form>
        {problems.length > 0 && (
          <ul role="alert" className="mt-3 text-sm text-red-700 dark:text-red-400">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
        {criteria.length > 0 && (
          <dl className="mt-3 text-xs text-muted">
            {criteria.map((c) => (
              <div key={c.field + c.operator}>
                <dt className="inline font-medium">{fieldOf(c.field)?.label}: </dt>
                <dd className="inline">{fieldOf(c.field)?.definition}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      {criteria.length > 0 && (
        <section aria-labelledby="scan-results">
          <h2 id="scan-results" className="text-lg font-semibold">
            {passing.length} of {scan.rows.length} pass every criterion
          </h2>
          {passing.length === 0 ? (
            <p className="mt-2 text-sm text-muted">No company passes every criterion. Loosen a threshold.</p>
          ) : (
            <ResultsTable rows={passing.slice(0, RESULT_LIMIT)} criteria={criteria} year={scan.year} back={back} />
          )}
          {passing.length > RESULT_LIMIT && <p className="mt-2 text-sm text-muted">Showing the first {RESULT_LIMIT}. Tighten a threshold to see fewer.</p>}
        </section>
      )}
    </div>
  );
}

function ResultsTable({ rows, criteria, year, back }: { rows: readonly MarketScanRow[]; criteria: readonly ScreenCriterion[]; year: number; back: string }) {
  return (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-border">
            <th className="py-1 pr-3">Company</th>
            {criteria.map((c) => (
              <th key={c.field + c.operator} className="py-1 pr-3">
                {ruleText(c)}
              </th>
            ))}
            <th className="py-1 pr-3">Research next</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ company, result, skippedBalances }) => {
            const listing = orionExchange(company.exchange);
            return (
              <tr key={company.cik} className="border-b border-border/50 align-top">
                <td className="py-1 pr-3">
                  {company.name}
                  <span className="block text-xs text-muted">
                    {company.ticker ? `${company.exchange ?? "No exchange"}: ${company.ticker}` : "No listing in SEC's list"}
                    {skippedBalances.length > 0 ? `. Balances left out: ${skippedBalances.join(", ")}` : ""}
                  </span>
                </td>
                {result.results.map((x) => (
                  <td key={x.criterion.field + x.criterion.operator} className="py-1 pr-3">
                    {show(x.value, fieldOf(x.criterion.field))}
                    {x.value.value !== null && x.value.note ? <span className="block text-xs text-muted">{x.value.note}</span> : null}
                  </td>
                ))}
                <td className="py-1 pr-3">
                  {listing && company.ticker ? (
                    <form action={spotFromMarketScanAction}>
                      <input type="hidden" name="cik" value={company.cik} />
                      <input type="hidden" name="reason" value={spotReason(year, result.results)} />
                      <input type="hidden" name="back" value={back} />
                      <button type="submit" className="rounded border border-border px-2 py-1 text-xs">
                        Add {company.ticker} to ideas
                      </button>
                    </form>
                  ) : (
                    <span className="text-xs text-muted">Not on NASDAQ or NYSE</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
