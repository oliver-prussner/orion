import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  currency,
  dateInTimeZone,
  MOVES_TOGETHER,
  presetScenarios,
  stressTest,
  toDecimal,
  type AllocationRow,
  type Decimal,
  type Scenario,
  type StressHolding,
} from "@/core/finance";
import { holdingCorrelations, loadStressContext, type AccountSnapshot, type HoldingCorrelations, type StressContext } from "@/core/portfolio";
import { customScenario, stressHoldings, type CustomScenarioInput } from "../services/stress-test";
import { stressViews } from "../services/stress-view";
import { grouped, marketName, Notice } from "./exposure-table";
import { NoTrades, nothingTraded } from "./no-trades";
import { StressExplorer } from "./stress-explorer";
import { Empty, Fold, PageTitle, Section } from "@/lib/ui/kit";
import { ShareBar } from "@/lib/ui/share-bar";
import { shortDate } from "@/lib/ui/dates";
import { requireUserDb } from "@/core/auth/require-user-db";
import { LoadingScreen } from "@/lib/ui/loading-screen";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Portfolio stress tests (roadmap D2, issue #114, D-029): hypothetical moves applied to current holdings. */
export function StressTestPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="page">
      <PageTitle title="Stress test" back={{ href: "/portfolio", label: "Portfolio" }}>
        What a crash, gold or the dollar would do to what you own. These are what-ifs, not forecasts.
      </PageTitle>
      <Suspense fallback={<LoadingScreen parts={["heading", "figure", "bars"]} />}>
        <StressTestContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function StressTestContent({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;
  const params = await searchParams;

  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const context = await loadStressContext(db, user.id, today);
  const snapshot = context.snapshot;
  if (nothingTraded(snapshot)) return <NoTrades hasAccount={snapshot.accounts.length > 0}>Add your trades to see what a crash would do to what you own.</NoTrades>;

  const ids = [...new Set(snapshot.accounts.flatMap((a) => (a.valuation?.holdings ?? []).filter((h) => h.marketValue !== null).map((h) => h.securityId)))];
  const correlations = await holdingCorrelations(db, ids, today);
  const custom: CustomScenarioInput = { au: first(params.au), us: first(params.us), other: first(params.other), base: first(params.base) };
  const selected = first(params.scenario);

  return (
    <div className="mt-6 flex flex-col gap-10">
      {snapshot.accounts.map((account) => (
        <AccountStress key={account.account.id} account={account} context={context} selected={selected} custom={custom} />
      ))}
      <MovesTogether correlations={correlations} tickerOf={(id) => context.securities.get(id)?.ticker ?? "Unknown"} />
    </div>
  );
}

function AccountStress({
  account,
  context,
  selected,
  custom,
}: {
  account: AccountSnapshot;
  context: StressContext;
  selected: string | undefined;
  custom: CustomScenarioInput;
}) {
  const base = currency(account.account.baseCurrency);
  const headingId = `stress-${account.account.id}`;
  if (account.problem) {
    return (
      <article aria-labelledby={headingId}>
        <h2 id={headingId} className="text-lg font-semibold">
          {account.account.name}
        </h2>
        <Notice>The holdings cannot be worked out until the trade that does not add up is fixed in Trades.</Notice>
      </article>
    );
  }
  const securities = context.securities;
  const { holdings, unpriced } = stressHoldings(account, securities, context.sectors, context.factors);
  const foreign = [...new Set(holdings.map((h) => h.currency).filter((c) => c !== base))].sort();
  const presets = presetScenarios(foreign);
  const hasCustom = Object.values(custom).some((v) => v !== undefined && v.trim() !== "");
  const customResult = hasCustom ? customScenario(custom, base, foreign) : null;
  const customError = customResult && "error" in customResult ? customResult.error : null;
  const scenarios: Scenario[] = customResult && !("error" in customResult) ? [customResult, ...presets] : presets;
  const results = scenarios.map((s) => stressTest(base, holdings, s));
  const tickerOf = (id: string) => securities.get(id)?.ticker ?? "Unknown";
  const views = stressViews(results, new Set(holdings.flatMap((h) => h.factors ?? [])), { ticker: tickerOf, source: (source, key) => moveSourceText(source, key, context.factorNames) });

  return (
    <article aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-lg font-semibold">
        {account.account.name} <span className="text-sm font-normal text-muted">{base}</span>
      </h2>

      {holdings.length === 0 ? (
        <Notice>No priced holdings in this account, so there is nothing to test yet.</Notice>
      ) : (
        <>
          <StressExplorer
            // A new set of typed moves starts from its own result.
            key={hasCustom ? JSON.stringify(custom) : "presets"}
            account={account.account.name}
            unit={base}
            scenarios={views}
            initial={customResult && !customError ? "custom" : selected}
            unknownHelp={
              <>
                Orion learns this from research links. Open a company, then Relationships, and add what it is exposed to, such as gold or interest rates.
              </>
            }
          />
          {unpriced.length > 0 && <p className="text-sm text-muted">Left out because they have no recent price: {unpriced.map(tickerOf).join(", ")}.</p>}

          <div className="mt-1 grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <details className="card px-4 text-[0.9375rem]" open={hasCustom}>
              <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Try your own moves</summary>
              <form method="get" className="flex flex-col gap-3 pt-1 pb-4" aria-label="Try your own moves">
                <p className="text-sm text-muted">Percentages, such as -20 for a 20% fall. Leave a box empty for no move.</p>
                {customError && (
                  <p role="alert" className="text-sm text-negative">
                    {customError}
                  </p>
                )}
                <div className="grid grid-cols-2 items-end gap-3">
                  <PercentField name="au" label="Australian shares" value={custom.au} />
                  <PercentField name="us" label="US shares" value={custom.us} />
                  <PercentField name="other" label="Other markets" value={custom.other} />
                  <PercentField name="base" label={`${base} against other currencies`} value={custom.base} />
                </div>
                <button type="submit" className="btn-primary self-start">
                  Run it
                </button>
              </form>
            </details>
            <Fold summary="What your holdings are linked to">
              <ul aria-label="Linked commodity or rate" className="flex flex-col gap-4">
                {factorExposure(holdings, context.factorNames).map((r) => (
                  <li key={r.key}>
                    <ShareBar label={r.key} value={`${grouped(r.weight.times(100), 1)}%`} share={r.weight.times(100).toNumber()} />
                  </li>
                ))}
              </ul>
              {context.proposedLinks > 0 && (
                <p className="mt-4 text-sm text-muted">
                  {context.proposedLinks === 1 ? "One of these links comes" : `${context.proposedLinks} of these links come`} from the company&rsquo;s own report and{" "}
                  <Link href="/research/waiting#company-links" className="underline">
                    {context.proposedLinks === 1 ? "waits" : "wait"} for you to accept
                  </Link>
                  .
                </p>
              )}
              <p className="mt-4 text-sm text-muted">
                A holding linked to two things counts under both. For market, currency and sector, see{" "}
                <Link href="/portfolio/allocation" className="underline">
                  Allocation
                </Link>
                .
              </p>
            </Fold>
          </div>
        </>
      )}
    </article>
  );
}

/** Share of the value linked to each commodity or rate; a holding linked to two counts under both. */
function factorExposure(holdings: readonly StressHolding[], names: ReadonlyMap<string, string>): AllocationRow[] {
  const total = holdings.reduce((s, h) => s.plus(h.value), toDecimal(0));
  if (total.isZero()) return [];
  const sums = new Map<string, Decimal>();
  for (const h of holdings) {
    const keys = h.factors && h.factors.length > 0 ? h.factors.map((f) => names.get(f) ?? f) : ["Not linked"];
    for (const k of new Set(keys)) sums.set(k, (sums.get(k) ?? toDecimal(0)).plus(h.value));
  }
  return [...sums]
    .map(([key, value]) => ({ key, value, weight: value.div(total) }))
    .sort((a, b) => (a.key === "Not linked" ? 1 : b.key === "Not linked" ? -1 : b.value.comparedTo(a.value) || a.key.localeCompare(b.key)));
}

function moveSourceText(source: string, key: string | null, names: ReadonlyMap<string, string>): string {
  switch (source) {
    case "security":
      return "This holding";
    case "factor":
      return `Linked to ${key ? (names.get(key) ?? key) : "a factor"}`;
    case "sector":
      return key ?? "Sector";
    case "market":
      return key ? marketName(key) : "Market";
    case "other":
      return "Other markets";
    default:
      return "No move";
  }
}

/** Pairs of holdings whose daily prices rose and fell together over the last year. */
function MovesTogether({ correlations, tickerOf }: { correlations: HoldingCorrelations; tickerOf: (id: string) => string }) {
  const shown = correlations.pairs.slice(0, 10);
  return (
    <Section title="Holdings that move together" id="moves-together">
      <p className="mb-3 max-w-prose text-sm text-muted">
        1 means two holdings always rise and fall together, 0 means they ignore each other. At {MOVES_TOGETHER.toString()} or more, your rules count the pair as one position, because in a fall it
        behaves like one.
      </p>
      {shown.length === 0 ? (
        <Empty>Not enough stored prices yet: each pair needs about three months of shared trading days.</Empty>
      ) : (
        <ul aria-label="Pairs of holdings" className="card grid grid-cols-1 gap-x-8 gap-y-4 p-4 lg:grid-cols-2">
          {shown.map((p) => (
            <li key={`${p.a}-${p.b}`}>
              <ShareBar
                label={
                  <>
                    <span className="font-semibold">
                      {tickerOf(p.a)} and {tickerOf(p.b)}
                    </span>{" "}
                    <span className="text-[0.84375rem] text-muted">{p.value.greaterThanOrEqualTo(MOVES_TOGETHER) ? "count as one" : ""}</span>
                  </>
                }
                value={p.value.toFixed(2)}
                share={Math.max(p.value.times(100).toNumber(), 0)}
              />
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-sm text-muted">
        {correlations.average && `Average of ${correlations.pairs.length} ${correlations.pairs.length === 1 ? "pair" : "pairs"}: ${correlations.average.toFixed(2)}. `}
        From daily closing prices, {shortDate(correlations.from, correlations.to)} to {shortDate(correlations.to)}.
        {correlations.tooShort.length > 0 && ` Too few prices to compare: ${correlations.tooShort.map(tickerOf).join(", ")}.`}
      </p>
    </Section>
  );
}

function PercentField({ name, label, value }: { name: string; label: string; value: string | undefined }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      {label}
      <span className="flex items-center gap-2">
        {/* Not the decimal keypad: on an iPhone it has no minus sign. */}
        <input name={name} defaultValue={value ?? ""} inputMode="text" className="figure w-full min-w-0 rounded border border-border bg-transparent px-2 py-1.5" />
        %
      </span>
    </label>
  );
}
