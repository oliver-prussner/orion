import Link from "next/link";
import { connection } from "next/server";
import { Fragment, Suspense } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import { portfolioRepository, type AccountRow } from "@/core/db/repositories/portfolio";
import { securityMasterRepository, type SecurityRow } from "@/core/db/repositories/securities";
import { databaseConfigured } from "@/core/db/server";
import { addMonths, dateInTimeZone, LedgerError, priceText, signedPercent, summariseFinancialYears, toDecimal, type Decimal, type PerformanceOutcome, type PerformanceResult, type PlainDate } from "@/core/finance";
import { accountPerformanceReport, marketBenchmarks, toLedgerEvents, tradeResults, type PortfolioDatabase } from "@/core/portfolio";
import { shortDate } from "@/lib/ui/dates";
import { Fold, PageTitle, Section, SmallPrint } from "@/lib/ui/kit";
import { LineChart, type ChartPeriod } from "@/lib/ui/line-chart";
import { PhoneTable } from "@/lib/ui/phone-table";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { stateOf, type AccountState } from "../services/account-state";
import { AttributionSection } from "./attribution-section";
import { BenchmarkForm } from "./benchmark-form";
import { NoTrades } from "./no-trades";
import { Notice } from "./exposure-table";
import { TradeResultsSection } from "./trade-results-section";

/** How each account has done: returns, where they came from, and gains and income by financial year. */
export function PerformancePage() {
  return (
    <section className="page">
      <PageTitle title="How you're doing" back={{ href: "/portfolio", label: "Portfolio" }}>
        Your return so far, what drove it, and how it compares with simply buying an index fund.
      </PageTitle>
      <Suspense fallback={<LoadingScreen parts={["figure", "heading", "form"]} />}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  await connection();
  if (!databaseConfigured()) return <Notice>The database is not connected in this environment, so there is nothing to show yet.</Notice>;
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;
  const accounts = await portfolioRepository(db, user.id).listAccounts();
  if (accounts.length === 0) {
    return (
      <NoTrades>Returns show here once your trades are in.</NoTrades>
    );
  }
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  return (
    <div className="mt-6 flex flex-col gap-10">
      {accounts.map((a) => (
        <AccountPerformance key={a.id} db={db} userId={user.id} account={a} today={today} named={accounts.length > 1} />
      ))}
    </div>
  );
}

async function AccountPerformance({ db, userId, account, today, named }: { db: PortfolioDatabase; userId: string; account: AccountRow; today: PlainDate; named: boolean }) {
  const repo = portfolioRepository(db, userId);
  const master = securityMasterRepository(db);
  const transactions = await repo.listTransactions(account.id);
  let state: AccountState;
  try {
    state = stateOf(account.baseCurrency, transactions);
  } catch (error) {
    if (!(error instanceof LedgerError)) throw error;
    return (
      <article aria-label={account.name}>
        <Notice>
          {account.name}: one trade does not add up, so returns can&apos;t be worked out. <Link className="underline" href="/portfolio/trades">Fix it in Trades</Link>.
        </Notice>
      </article>
    );
  }
  const ids = [...new Set([...transactions.flatMap((t) => [t.securityId, t.relatedSecurityId]), account.benchmarkSecurityId].filter((id): id is string => id !== null))];
  const [securities, extraBenchmarks] = await Promise.all([master.findByIds(ids), marketBenchmarks(db)]);
  const benchmark = account.benchmarkSecurityId ? (securities.get(account.benchmarkSecurityId)?.ticker ?? "?") : null;
  const report = await accountPerformanceReport(db, userId, account.id, today, {
    benchmarkLabel: benchmark ? `benchmark (${benchmark})` : undefined,
    extraBenchmarks,
  });
  const market = extraBenchmarks[0];
  const trades = market ? await tradeResults(db, account, toLedgerEvents(transactions), today, market) : [];
  const compared = report.attribution?.benchmarks.some((b) => b.benchmarkReturn !== null);

  return (
    <article aria-label={account.name} className="flex flex-col gap-7">
      {named && <h2 className="text-xl font-semibold">{account.name}</h2>}
      <Section title="Returns">
        <div className="card p-4">
          <PerformanceSummary outcome={report.performance} securities={securities} currency={account.baseCurrency} benchmark={benchmark} today={today} />
        </div>
      </Section>
      {(report.attribution || report.attributionNote) && (
        <Section title="Where the return came from">
          <div>
            <AttributionSection attribution={report.attribution} note={report.attributionNote} securities={securities} currency={account.baseCurrency} today={today} />
            {!compared && <p className="mt-2 text-xs text-muted">The comparison with the ASX 200 and the S&amp;P 500 appears once their prices have been collected, usually within a day.</p>}
          </div>
        </Section>
      )}
      {market && trades.length > 0 && (
        <Section title="Trade by trade">
          <TradeResultsSection trades={trades} securities={securities} currency={account.baseCurrency} index={market.label} today={today} />
        </Section>
      )}
      <Section title="Compare with">
        <Fold summary={benchmark ? `Also compared with ${benchmark}` : "Add another index fund"}>
          <BenchmarkForm accountId={account.id} current={benchmark} />
        </Fold>
      </Section>
      {(state.realisedGains.length > 0 || state.income.length > 0) && (
        <Section title="By financial year">
          <YearTable state={state} currency={account.baseCurrency} />
        </Section>
      )}
    </article>
  );
}

function percent(value: Decimal): string {
  return signedPercent(value, 2).replace("+", "");
}

function PerformanceSummary({
  outcome,
  securities,
  currency,
  benchmark,
  today,
}: {
  outcome: PerformanceOutcome;
  securities: Map<string, SecurityRow>;
  currency: string;
  benchmark: string | null;
  today: PlainDate;
}) {
  if (outcome.status === "no_holdings") return <p className="text-sm text-muted">Nothing held yet.</p>;
  if (outcome.status === "missing_prices") {
    const codes = outcome.securityIds.map((id) => securities.get(id)?.ticker ?? "?").join(", ");
    return (
      <p className="text-sm text-muted">
        Returns need a closing price for every holding on every day. Prices are missing from {shortDate(outcome.firstMissingOn, today)} for {codes}. They fill in
        once the nightly price sync has loaded the history.
      </p>
    );
  }
  const r = outcome.result;
  const fall = r.risk?.maxDrawdown;
  const rows: [string, string][] = [
    ["Value now", priceText(r.endValue, currency)],
    ["Net money in", priceText(r.netFlows, currency)],
    ["Gain incl. dividends", priceText(r.gain, currency)],
    ["Return so far", percent(r.timeWeighted)],
  ];
  const more: [string, string][] = [
    ["Measured from", `${shortDate(r.from, today)}, ${r.shortened ? "the first day with a price for every holding" : "the day before your first trade"}`],
    ["Return per year", r.timeWeightedAnnualised ? percent(r.timeWeightedAnnualised) : (r.notes.timeWeightedAnnualised ?? "Not available")],
    ["Your own money's return, per year", r.moneyWeighted ? percent(r.moneyWeighted) : (r.notes.moneyWeighted ?? "Not available")],
    ["How much it swings in a year", r.risk ? percent(r.risk.volatility) : (r.notes.risk ?? "Not available")],
    [
      "Biggest fall",
      !fall
        ? (r.notes.risk ?? "Not available")
        : fall.depth.isZero()
          ? "None"
          : `${percent(fall.depth)}, ${shortDate(fall.peakDate, today)} to ${shortDate(fall.troughDate, today)}, ${fall.recoveryDate ? `recovered by ${shortDate(fall.recoveryDate, today)}` : "not yet recovered"}`,
    ],
  ];
  if (benchmark) {
    const rel = r.risk?.relative;
    const missing = r.notes.relative ?? "Not available";
    more.push([`Beta to ${benchmark}`, rel ? rel.beta.toDecimalPlaces(2, 4).toFixed(2) : missing]);
    more.push([`Tracking error to ${benchmark}, per year`, rel ? percent(rel.trackingError) : missing]);
  }
  return (
    <>
      {r.excluded.length > 0 && (
        <div role="note" className="mb-2 rounded-lg bg-surface p-3 text-sm">
          <p>Left out of these figures (value, flows and returns), so the rest can still be measured:</p>
          <ul className="list-disc pl-5">
            {r.excluded.map((e) => (
              <li key={e.securityId}>
                {securities.get(e.securityId)?.ticker ?? "?"}: {plainDates(e.detail, today)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <GrowthChart result={r} currency={currency} today={today} />
      <Figures rows={rows} />
      <SmallPrint summary="Yearly rates and swings">
        <div className="text-foreground">
          <Figures rows={more} />
        </div>
        <p className="mt-3">
        Return so far ignores when you added money (time-weighted), so it can be compared with an index. Your own money&apos;s return counts the timing too (money-weighted, XIRR). Swings are the yearly volatility.
        </p>
      </SmallPrint>
    </>
  );
}

function Figures({ rows }: { rows: readonly (readonly [string, string])[] }) {
  return (
    <dl className="mt-3 divide-y divide-border text-[0.9375rem]">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-4 py-2">
          <dt className="text-muted">{label}</dt>
          <dd className="max-w-[60%] text-right tabular-nums text-pretty">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const PERIODS = [
  { months: 1, label: "1 month" },
  { months: 3, label: "3 months" },
  { months: 6, label: "6 months" },
  { months: 12, label: "1 year" },
] as const;

/** More days than this and the line keeps one point a week: a phone can't show more. */
const DAILY_POINTS = 550;

/** The return so far as a line to drag along: what 100 put in at the start would be worth. */
function GrowthChart({ result, currency, today }: { result: PerformanceResult; currency: string; today: PlainDate }) {
  const last = result.growth.length - 1;
  const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
  const weekly = result.growth.length > DAILY_POINTS;
  // Markets are shut at weekends, so those days only repeat Friday.
  const points = result.growth.filter((p, i) => i === 0 || i === last || (weekly ? weekday(p.date) === 5 : weekday(p.date) % 6 !== 0));
  if (points.length < 2) return null;
  const hundred = priceText(toDecimal(100), currency, 0);

  const end = points.at(-1)!;
  const since = (id: string, label: string, from: number): ChartPeriod => {
    const start = points[from]!.value;
    const change = start.isZero() ? null : end.value.dividedBy(start).minus(1);
    return { id, label, from, change: change ? signedPercent(change, 2) : "–", tone: !change || change.isZero() ? undefined : change.isNegative() ? "down" : "up" };
  };
  const periods = PERIODS.flatMap(({ months, label }) => {
    const from = points.findLastIndex((p) => p.date <= addMonths(result.to, -months));
    return from > 0 ? [since(String(months), label, from)] : [];
  });
  // Four choices fit across a phone, five don't.
  if (periods.length === PERIODS.length) periods.splice(2, 1);
  periods.push(since("all", "So far", 0));
  return (
    <>
      <p className="mb-3 text-sm text-muted">What {hundred} put in at the start would be worth</p>
      <LineChart
        label={`Growth of ${hundred}. Use the arrow keys to move along the line.`}
        points={points.map((p) => ({ day: shortDate(p.date, today), text: priceText(p.value.times(100), currency), plot: p.value.toNumber() }))}
        periods={periods}
        start="all"
      />
    </>
  );
}

/** Dates inside a sentence from the calculations, written the way people say them. */
function plainDates(text: string, today: PlainDate): string {
  return text.replace(/\d{4}-\d{2}-\d{2}/g, (d) => shortDate(d, today));
}

function YearTable({ state, currency }: { state: AccountState; currency: string }) {
  const money = (value: Decimal) => priceText(value, currency);
  const years = summariseFinancialYears(state.realisedGains, state.income);
  return (
    <>
      <PhoneTable
        label="Realised gains and income by financial year"
        columns={["Year to 30 June", "Net capital gain", "Dividends", "Franking credits", "Gains held 12+ months", "Other gains", "Losses", "Interest"]}
        rows={years.map((y) => ({
          id: String(y.financialYear),
          cells: [
            `FY${y.financialYear}`,
            <Fragment key="net">
              {money(y.netCapitalGain)}
              {y.netCapitalLoss.isPositive() && !y.netCapitalLoss.isZero() && <span className="block font-sans text-xs text-muted">loss to carry forward {money(y.netCapitalLoss)}</span>}
            </Fragment>,
            money(y.dividends),
            money(y.frankingCredits),
            money(y.discountableGains),
            money(y.otherGains),
            money(y.losses),
            money(y.interest),
          ],
        }))}
      />
      <SmallPrint>
        Estimate for this account only. Net capital gain applies the 50% discount for individuals after this year&apos;s losses; it does not know about losses
        carried forward or your other assets. Sales from 1 July 2027 fall under new rules it does not count yet. Check with your tax adviser. <Link href="/portfolio/capital-gains" className="underline">Capital gains</Link> combines your accounts and carries losses forward.
      </SmallPrint>
    </>
  );
}
