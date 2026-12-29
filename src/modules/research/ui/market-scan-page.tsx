import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import { dateInTimeZone, type Decimal, type RatioDefinition } from "@/core/finance";
import type { CriterionResult, ScreenCriterion, ScreenValue } from "@/core/research/discovery";
import { orionExchange } from "@/core/research/universe";
import { shortDate, savedDay } from "@/lib/ui/dates";
import { Empty, PageTitle, Section } from "@/lib/ui/kit";
import { PhoneTable } from "@/lib/ui/phone-table";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { loadMarketScan, MARKET_SCAN_DEFINITIONS, type MarketScanRow } from "../services/market-scan";
import { spotFromMarketScanAction } from "./market-scan-actions";
import { all, readCriteria, RuleHead, ScreenForm, type Params } from "./screen-form";

const FORM_ROWS = 4;
const RESULT_LIMIT = 100;

/** The US market scan (issue #203): Orion's screens over every US filer, from SEC's free figures. */
export function MarketScanPage({ searchParams }: { searchParams: Promise<Params> }) {
  return (
    <div className="page flex flex-col gap-6">
      <PageTitle title="US market scan" back={{ href: "/research/discover", label: "Discover" }}>
        Your own rules over every US company. Passing is a reason to research one, not a reason to buy it.
      </PageTitle>
      <Suspense
        fallback={<LoadingScreen parts={["form", "heading", "bars"]} className="flex flex-col gap-6" />}
      >
        <MarketScanContent searchParams={searchParams} />
      </Suspense>
    </div>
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

async function MarketScanContent({ searchParams }: { searchParams: Promise<Params> }) {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Empty>{ctx.message}</Empty>;
  const { db } = ctx;
  const params = await searchParams;
  const { criteria, problems } = readCriteria(params, fieldOf);
  const spotted = all(params.spotted)[0];
  const error = all(params.error)[0];
  const query = new URLSearchParams();
  for (const c of criteria) {
    query.append("field", c.field);
    query.append("op", c.operator);
    query.append("min", c.threshold.toString());
  }
  const back = `/research/discover/market${query.size ? `?${query}` : ""}`;

  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const scan = await loadMarketScan(db, today, criteria);
  const passing = scan.rows.filter((r) => r.result.passedAll);
  const refreshed = scan.lastRefreshed ? savedDay(scan.lastRefreshed) : undefined;

  return (
    <>
      {spotted && (
        <p role="status" className="card p-4 text-[0.9375rem]">
          Added {spotted} to the idea pipeline as spotted.{" "}
          <Link href="/research/discover?show=ideas" className="font-semibold underline">
            See the pipeline
          </Link>
        </p>
      )}
      {error && (
        <p role="alert" className="card p-4 text-[0.9375rem] text-negative">
          {error}
        </p>
      )}
      {criteria.length > 0 && (
        <Section title={`${passing.length} of ${scan.rows.length} pass every criterion`}>
          {passing.length === 0 ? <Empty>No company passes every criterion. Loosen a threshold below.</Empty> : <Results rows={passing.slice(0, RESULT_LIMIT)} criteria={criteria} year={scan.year} back={back} />}
          {passing.length > RESULT_LIMIT && <p className="mt-2.5 text-sm text-muted">Showing the first {RESULT_LIMIT}. Tighten a threshold to see fewer.</p>}
        </Section>
      )}
      <Section title="Criteria">
        <ScreenForm
          action="/research/discover/market"
          rows={FORM_ROWS}
          fields={MARKET_SCAN_DEFINITIONS}
          criteria={criteria}
          problems={problems}
          hint="Type 15 for 15%. Money is in millions of US dollars: 100 means US$100m. Type 2 for 2x."
          button="Run scan"
        />
      </Section>
      <p className="text-sm text-muted">
        {scan.companyCount === 0
          ? "No SEC figures are stored yet. The monthly sync (first Saturday of each month) loads them."
          : `${scan.companyCount.toLocaleString("en-AU")} ${scan.companyCount === 1 ? "company" : "companies"} with figures for ${scan.year - 1} and ${scan.year} from SEC's free data${refreshed ? `, last refreshed ${shortDate(refreshed, today)}` : ""}. Orion works out the ratios.`}
        {scan.unlistedCount === null
          ? scan.companyCount > 0 && " Their stock codes are not loaded yet, so the list includes loan trusts and other filers you cannot buy."
          : scan.unlistedCount > 0 && ` Another ${scan.unlistedCount.toLocaleString("en-AU")} ${scan.unlistedCount === 1 ? "filer that does" : "filers that do"} not trade on NASDAQ or NYSE, such as loan trusts, ${scan.unlistedCount === 1 ? "is" : "are"} left out.`}
      </p>
    </>
  );
}

function Results({ rows, criteria, year, back }: { rows: readonly MarketScanRow[]; criteria: readonly ScreenCriterion[]; year: number; back: string }) {
  return (
    <>
      <PhoneTable
        label="Companies that pass"
        columns={["Company", ...criteria.map((c) => <RuleHead key={c.field + c.operator} label={fieldOf(c.field)?.label ?? c.field} rule={`${c.operator === "at_least" ? "at least" : "at most"} ${format(c.threshold, fieldOf(c.field))}`} />)]}
        rows={rows.map(({ company, result, skippedBalances }) => {
          const listing = orionExchange(company.exchange);
          const notes = result.results.flatMap((x) => (x.value.value !== null && x.value.note ? [`${fieldOf(x.criterion.field)?.label}: ${x.value.note}`] : []));
          return {
            id: company.cik,
            cells: [company.name, ...result.results.map((x) => show(x.value, fieldOf(x.criterion.field)))],
            detail: (
              <div className="flex flex-col items-start gap-2">
                <p className="text-muted">
                  {company.ticker ? `${company.exchange ?? "No exchange"}: ${company.ticker}` : "No listing in SEC's list"}
                  {skippedBalances.length > 0 ? `. Balances left out: ${skippedBalances.join(", ")}` : ""}
                </p>
                {notes.map((n) => (
                  <p key={n}>{n}</p>
                ))}
                {listing && company.ticker ? (
                  <form action={spotFromMarketScanAction}>
                    <input type="hidden" name="cik" value={company.cik} />
                    <input type="hidden" name="reason" value={spotReason(year, result.results)} />
                    <input type="hidden" name="back" value={back} />
                    <button type="submit" className="btn-primary">
                      Add {company.ticker} to ideas
                    </button>
                  </form>
                ) : (
                  <p>Not on NASDAQ or NYSE, so Orion can&apos;t follow it.</p>
                )}
              </div>
            ),
          };
        })}
      />
      <p className="mt-2.5 text-sm text-muted">Tap a company to add it to your ideas.</p>
    </>
  );
}
