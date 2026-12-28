import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import { portfolioRepository, type AccountRow } from "@/core/db/repositories/portfolio";
import { securityMasterRepository, type SecurityRow } from "@/core/db/repositories/securities";
import { databaseConfigured } from "@/core/db/server";
import { dateInTimeZone, LedgerError, summariseFinancialYears, type Decimal, type PerformanceOutcome, type PlainDate } from "@/core/finance";
import { accountPerformanceReport, SP500_AUD, type PortfolioDatabase } from "@/core/portfolio";
import { Empty, PageTitle, Section } from "@/lib/ui/kit";
import { accountState, type AccountState } from "../services/account-state";
import { AttributionSection } from "./attribution-section";
import { BenchmarkForm } from "./benchmark-form";
import { grouped, Notice } from "./exposure-table";

/** How each account has done: returns, where they came from, and gains and income by financial year. */
export function PerformancePage() {
  return (
    <section className="page">
      <PageTitle title="How you're doing" back={{ href: "/portfolio", label: "Portfolio" }}>
        Your return so far, what drove it, and how it compares with simply buying an index fund.
      </PageTitle>
      <Suspense fallback={<p className="mt-6 text-muted">Loading…</p>}>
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
      <div className="mt-6">
        <Empty
          action={
            <Link className="btn-primary" href="/portfolio/trades">
              Add your account
            </Link>
          }
        >
          Returns show here once your trades are in.
        </Empty>
      </div>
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
  let state: AccountState;
  try {
    state = await accountState(repo, account.id);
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
  const transactions = await repo.listTransactions(account.id);
  const ids = [...new Set([...transactions.map((t) => t.securityId), account.benchmarkSecurityId].filter((id): id is string => id !== null))];
  const [securities, active] = await Promise.all([master.findByIds(ids), master.findActive(SP500_AUD.exchangeCode, [SP500_AUD.ticker])]);
  const sp500 = active.get(SP500_AUD.ticker);
  const benchmark = account.benchmarkSecurityId ? (securities.get(account.benchmarkSecurityId)?.ticker ?? "?") : null;
  const report = await accountPerformanceReport(db, userId, account.id, today, {
    benchmarkLabel: benchmark ? `benchmark (${benchmark})` : undefined,
    extraBenchmarks: sp500 ? [{ label: SP500_AUD.label, securityId: sp500.id }] : [],
  });
  const comparesSp500 = report.attribution?.benchmarks.some((b) => b.label === SP500_AUD.label && b.benchmarkReturn !== null);

  return (
    <article aria-label={account.name} className="flex flex-col gap-7">
      {named && <h2 className="text-xl font-semibold">{account.name}</h2>}
      <Section title="Returns">
        <div className="card p-4">
          <PerformanceSummary outcome={report.performance} securities={securities} currency={account.baseCurrency} benchmark={benchmark} />
        </div>
      </Section>
      {(report.attribution || report.attributionNote) && (
        <Section title="Where the return came from">
          <div className="card p-4">
            <AttributionSection attribution={report.attribution} note={report.attributionNote} securities={securities} currency={account.baseCurrency} />
            {!comparesSp500 && <p className="mt-2 text-xs text-muted">The S&amp;P 500 comparison appears once its prices have been collected, usually within a day.</p>}
          </div>
        </Section>
      )}
      <Section title="Compare with">
        <div className="card p-4">
          <BenchmarkForm accountId={account.id} current={benchmark} />
        </div>
      </Section>
      {(state.realisedGains.length > 0 || state.income.length > 0) && (
        <Section title="By financial year">
          <div className="card p-4">
            <YearTable state={state} />
          </div>
        </Section>
      )}
    </article>
  );
}

function percent(value: Decimal): string {
  return `${value.times(100).toDecimalPlaces(2, 4).toFixed(2)}%`;
}

function PerformanceSummary({
  outcome,
  securities,
  currency,
  benchmark,
}: {
  outcome: PerformanceOutcome;
  securities: Map<string, SecurityRow>;
  currency: string;
  benchmark: string | null;
}) {
  if (outcome.status === "no_holdings") return <p className="text-sm text-muted">Nothing held yet.</p>;
  if (outcome.status === "missing_prices") {
    const codes = outcome.securityIds.map((id) => securities.get(id)?.ticker ?? "?").join(", ");
    return (
      <p className="text-sm text-muted">
        Returns need a closing price for every holding on every day. Prices are missing from {outcome.firstMissingOn} for {codes}. They fill in
        once the nightly price sync has loaded the history.
      </p>
    );
  }
  const r = outcome.result;
  const rows: [string, string][] = [
    [
      "Period",
      `${r.from} to ${r.to} (${r.days} days)${r.shortened ? ", from the earliest date with prices for every holding" : ", since the first trade"}`,
    ],
    [`Value now (${currency})`, grouped(r.endValue, 2)],
    [`Net money in (${currency})`, grouped(r.netFlows, 2)],
    [`Gain incl. dividends (${currency})`, grouped(r.gain, 2)],
    ["Return so far", percent(r.timeWeighted)],
    ["Return per year", r.timeWeightedAnnualised ? percent(r.timeWeightedAnnualised) : (r.notes.timeWeightedAnnualised ?? "Not available")],
    ["Your own money's return, per year", r.moneyWeighted ? percent(r.moneyWeighted) : (r.notes.moneyWeighted ?? "Not available")],
    ["How much it swings in a year", r.risk ? percent(r.risk.volatility) : (r.notes.risk ?? "Not available")],
    [
      "Biggest fall",
      r.risk
        ? r.risk.maxDrawdown.depth.isZero()
          ? "None"
          : `${percent(r.risk.maxDrawdown.depth)} (${r.risk.maxDrawdown.peakDate} to ${r.risk.maxDrawdown.troughDate}, ${r.risk.maxDrawdown.recoveryDate ? `recovered ${r.risk.maxDrawdown.recoveryDate}` : "not yet recovered"})`
        : (r.notes.risk ?? "Not available"),
    ],
  ];
  if (benchmark) {
    const rel = r.risk?.relative;
    const missing = r.notes.relative ?? "Not available";
    rows.push([`Beta to ${benchmark}`, rel ? rel.beta.toDecimalPlaces(2, 4).toFixed(2) : missing]);
    rows.push([`Tracking error to ${benchmark}, per year`, rel ? percent(rel.trackingError) : missing]);
  }
  return (
    <>
      {r.excluded.length > 0 && (
        <div role="note" className="mb-2 rounded-xl bg-attention-surface p-3 text-sm">
          <p>Left out of these figures (value, flows and returns), so the rest can still be measured:</p>
          <ul className="list-disc pl-5">
            {r.excluded.map((e) => (
              <li key={e.securityId}>
                {securities.get(e.securityId)?.ticker ?? "?"}: {e.detail}
              </li>
            ))}
          </ul>
        </div>
      )}
      <dl className="divide-y divide-border text-[0.9375rem]">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0">
            <dt className="text-muted">{label}</dt>
            <dd className="max-w-[60%] text-right tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs text-muted">
        Return so far ignores when you added money (time-weighted), so it can be compared with an index. Your own money&apos;s return counts the timing too (money-weighted, XIRR). Swings are the yearly volatility.
      </p>
    </>
  );
}

function YearTable({ state }: { state: AccountState }) {
  const years = summariseFinancialYears(state.realisedGains, state.income);
  const cell = "py-1 pr-3 text-right tabular-nums";
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Realised gains and income by financial year</caption>
        <thead className="text-muted">
          <tr>
            <th className="py-1 pr-3 font-normal">Year to 30 June</th>
            <th className="py-1 pr-3 text-right font-normal">Gains held 12+ months</th>
            <th className="py-1 pr-3 text-right font-normal">Other gains</th>
            <th className="py-1 pr-3 text-right font-normal">Losses</th>
            <th className="py-1 pr-3 text-right font-normal">Net capital gain</th>
            <th className="py-1 pr-3 text-right font-normal">Dividends</th>
            <th className="py-1 pr-3 text-right font-normal">Franking credits</th>
            <th className="py-1 text-right font-normal">Interest</th>
          </tr>
        </thead>
        <tbody>
          {years.map((y) => (
            <tr key={y.financialYear}>
              <td className="py-1 pr-3">FY{y.financialYear}</td>
              <td className={cell}>{grouped(y.discountableGains, 2)}</td>
              <td className={cell}>{grouped(y.otherGains, 2)}</td>
              <td className={cell}>{grouped(y.losses, 2)}</td>
              <td className={cell}>
                {grouped(y.netCapitalGain, 2)}
                {y.netCapitalLoss.isPositive() && <span className="block text-xs text-muted">loss to carry forward {grouped(y.netCapitalLoss, 2)}</span>}
              </td>
              <td className={cell}>{grouped(y.dividends, 2)}</td>
              <td className={cell}>{grouped(y.frankingCredits, 2)}</td>
              <td className="py-1 text-right tabular-nums">{grouped(y.interest, 2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-muted">
        Estimate for this account only. Net capital gain applies the 50% discount for individuals after this year&apos;s losses; it does not know about losses
        carried forward or your other assets. Check with your tax adviser. <Link href="/portfolio/capital-gains" className="underline">Capital gains</Link> combines your accounts and carries losses forward.
      </p>
    </div>
  );
}
