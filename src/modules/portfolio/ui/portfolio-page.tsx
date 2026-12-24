import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { portfolioRepository, type AccountRow, type TransactionRow } from "@/core/db/repositories/portfolio";
import { securityMasterRepository, type SecurityRow } from "@/core/db/repositories/securities";
import { journalRepository } from "@/core/db/repositories/journal";
import { thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { databaseConfigured, getDb } from "@/core/db/server";
import { dateInTimeZone, LedgerError, summariseFinancialYears, type Decimal, type HoldingValue, type PerformanceOutcome, type PlainDate } from "@/core/finance";
import { accountPerformanceReport, portfolioSnapshot, SP500_AUD, type AccountSnapshot } from "@/core/portfolio";
import { currentThesisStates } from "@/core/theses/current";
import type { Health } from "@/core/finance";
import { portfolioModule } from "../index";
import { accountState, type AccountState } from "../services/account-state";
import { AccountForm } from "./account-form";
import { AttributionSection } from "./attribution-section";
import { BenchmarkForm } from "./benchmark-form";
import { deleteTransactionAction } from "./actions";
import { HoldingsCheckForm } from "./holdings-check-form";
import { ImportForm } from "./import-form";
import { InboxSection } from "./inbox-section";
import { RiskSummary } from "./risk-summary";
import { TransactionForm } from "./transaction-form";
import { requireUserDb } from "@/core/auth/require-user-db";

export function PortfolioPage() {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">{portfolioModule.label}</h1>
      <p className="mt-2 text-muted">{portfolioModule.summary}</p>
      <p className="mt-2 text-sm">
        <Link href="/portfolio/stress-test" className="underline">
          Stress test your holdings
        </Link>
        {" · "}
        <Link href="/portfolio/allocation" className="underline">
          Allocation and concentration
        </Link>
        {" · "}
        <Link href="/portfolio/classifications" className="underline">
          Your classifications
        </Link>
        {" · "}
        <Link href="/portfolio/income" className="underline">
          Dividend income
        </Link>
        {" · "}
        <Link href="/portfolio/capital-gains" className="underline">
          Capital gains by financial year
        </Link>
        {" · "}
        <Link href="/portfolio/policy" className="underline">
          Investment policy
        </Link>
        {" · "}
        <Link href="/portfolio/fit" className="underline">
          What if I add this?
        </Link>
        {" · "}
        <Link href="/portfolio/opportunities" className="underline">
          Opportunity cost
        </Link>
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <PortfolioContent />
      </Suspense>
    </section>
  );
}

async function PortfolioContent() {
  // Per-user data: always render at request time, never at build.
  await connection();
  if (!databaseConfigured()) {
    return <Notice>The database is not connected in this environment, so there is nothing to show yet.</Notice>;
  }
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;

  const repo = portfolioRepository(db, user.id);
  const accounts = await repo.listAccounts();
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const snapshot = accounts.length > 0 ? await portfolioSnapshot(db, user.id, today) : null;

  return (
    <div className="mt-8 flex flex-col gap-10">
      <InboxSection db={db} userId={user.id} accounts={accounts} />
      {snapshot && (
        <Suspense fallback={<p className="text-sm text-muted">Loading risk…</p>}>
          <RiskSummary db={db} userId={user.id} today={today} snapshot={snapshot} />
        </Suspense>
      )}
      {accounts.length === 0 && <Notice>No accounts yet. Add your CommSec account, then import its statements.</Notice>}
      {accounts.map((account) => (
        <AccountSection key={account.id} account={account} userId={user.id} today={today} snapshot={snapshot?.accounts.find((a) => a.account.id === account.id) ?? null} />
      ))}
      <div>
        <h2 className="mb-3 text-lg font-semibold">Add an account</h2>
        <AccountForm />
      </div>
    </div>
  );
}

async function AccountSection({
  account,
  userId,
  today,
  snapshot,
}: {
  account: AccountRow;
  userId: string;
  today: PlainDate;
  snapshot: AccountSnapshot | null;
}) {
  const db = getDb();
  const repo = portfolioRepository(db, userId);
  const transactions = await repo.listTransactions(account.id);
  const securityIds = [
    ...new Set([...transactions.flatMap((t) => [t.securityId, t.relatedSecurityId]), account.benchmarkSecurityId].filter((id): id is string => id !== null)),
  ];
  const master = securityMasterRepository(db);
  const securities = await master.findByIds(securityIds);

  let state: AccountState | null = null;
  let ledgerProblem: string | null = null;
  try {
    state = await accountState(repo, account.id);
  } catch (error) {
    if (!(error instanceof LedgerError)) throw error;
    const t = transactions.find((row) => row.id === error.eventId);
    const what = t ? `the ${t.type} of ${t.quantity ?? ""} ${t.securityId ? (securities.get(t.securityId)?.ticker ?? "") : ""} on ${t.tradeDate}`.replace(/\s+/g, " ") : "a transaction";
    ledgerProblem = `${what}: ${error.message.replace(/^Transaction \S+: /, "")}. If the units came from a takeover, transfer or a trade before your first statement, enter that first.`;
  }
  const sp500 = (await master.findActive(SP500_AUD.exchangeCode, [SP500_AUD.ticker])).get(SP500_AUD.ticker);
  const benchmarkTicker = account.benchmarkSecurityId ? (securities.get(account.benchmarkSecurityId)?.ticker ?? "?") : null;
  const report = state
    ? await accountPerformanceReport(db, userId, account.id, today, {
        benchmarkLabel: benchmarkTicker ? `benchmark (${benchmarkTicker})` : undefined,
        extraBenchmarks: sp500 ? [{ label: SP500_AUD.label, securityId: sp500.id }] : [],
      })
    : null;
  const performance = report?.performance ?? null;
  const values = new Map((snapshot?.valuation?.holdings ?? []).map((h) => [h.securityId, h]));
  const theses = state
    ? await currentThesisStates(
        { journal: journalRepository(db, userId), checks: thesisChecksRepository(db, userId) },
        state.holdings.map((h) => h.securityId),
      )
    : new Map();
  const health = new Map([...theses].map(([id, t]) => [id, t.state.health as Health | null]));

  return (
    <article aria-labelledby={`account-${account.id}`} className="flex flex-col gap-6">
      <h2 id={`account-${account.id}`} className="text-xl font-semibold">
        {account.name} <span className="text-sm font-normal text-muted">{account.broker} · {account.baseCurrency}</span>
      </h2>

      <div>
        <h3 className="mb-2 font-medium">Holdings</h3>
        {ledgerProblem && (
          <p role="alert" className="mb-2 text-sm text-red-600 dark:text-red-400">
            Holdings cannot be worked out until this is fixed: {ledgerProblem}
          </p>
        )}
        {state && <HoldingsTable state={state} securities={securities} currency={account.baseCurrency} values={values} theses={health} />}
      </div>

      {performance && (
        <div>
          <h3 className="mb-2 font-medium">Performance</h3>
          <PerformanceSummary
            outcome={performance}
            securities={securities}
            currency={account.baseCurrency}
            benchmark={account.benchmarkSecurityId ? (securities.get(account.benchmarkSecurityId)?.ticker ?? "?") : null}
          />
          {report && (report.attribution || report.attributionNote) && (
            <div className="mt-4">
              <h4 className="mb-2 font-medium">Where the return came from</h4>
              <AttributionSection attribution={report.attribution} note={report.attributionNote} securities={securities} currency={account.baseCurrency} />
              {!report.attribution?.benchmarks.some((b) => b.label === SP500_AUD.label && b.benchmarkReturn !== null) && <p className="mt-1 text-xs text-muted">To compare with the S&amp;P 500 in Australian dollars, add IVV to a watchlist so its prices are stored.</p>}
            </div>
          )}
          <div className="mt-4">
            <BenchmarkForm accountId={account.id} current={account.benchmarkSecurityId ? (securities.get(account.benchmarkSecurityId)?.ticker ?? null) : null} />
          </div>
        </div>
      )}

      {state && (state.realisedGains.length > 0 || state.income.length > 0) && (
        <div>
          <h3 className="mb-2 font-medium">By financial year</h3>
          <YearTable state={state} />
        </div>
      )}

      <div>
        <h3 className="mb-2 font-medium">Check against CommSec</h3>
        <HoldingsCheckForm accountId={account.id} />
      </div>

      <div>
        <h3 className="mb-2 font-medium">Import from CommSec</h3>
        <ImportForm accountId={account.id} />
      </div>

      <div>
        <h3 className="mb-2 font-medium">Add a transaction</h3>
        <TransactionForm accountId={account.id} />
      </div>

      <div>
        <h3 className="mb-2 font-medium">Transactions ({transactions.length})</h3>
        {transactions.length > 0 && <TransactionsTable transactions={transactions} securities={securities} />}
      </div>
    </article>
  );
}

function HoldingsTable({
  state,
  securities,
  currency,
  values,
  theses,
}: {
  state: AccountState;
  securities: Map<string, SecurityRow>;
  currency: string;
  values: Map<string, HoldingValue>;
  /** Current thesis health per held security (#191); a missing entry means no thesis. */
  theses: Map<string, Health | null>;
}) {
  if (state.holdings.length === 0) return <p className="text-sm text-muted">No open holdings.</p>;
  return (
    <table className="w-full text-left text-sm">
      <caption className="sr-only">Holdings</caption>
      <thead className="text-muted">
        <tr>
          <th className="py-1 pr-3 font-normal">Security</th>
          <th className="py-1 pr-3 text-right font-normal">Units</th>
          <th className="py-1 pr-3 text-right font-normal">Cost base ({currency})</th>
          <th className="py-1 pr-3 text-right font-normal">Average cost</th>
          <th className="py-1 pr-3 text-right font-normal">Last price</th>
          <th className="py-1 pr-3 text-right font-normal">Value ({currency})</th>
          <th className="py-1 pr-3 text-right font-normal">Unrealised gain</th>
          <th className="py-1 pr-3 font-normal">Held since</th>
          <th className="py-1 font-normal">Thesis</th>
        </tr>
      </thead>
      <tbody>
        {state.holdings.map((h) => {
          const security = securities.get(h.securityId);
          return (
            <tr key={h.securityId}>
              <td className="py-1 pr-3">
                <span className="font-medium">{security?.ticker ?? "?"}</span> {security?.name}
              </td>
              <td className="py-1 pr-3 text-right tabular-nums">{grouped(h.quantity, 0)}</td>
              <td className="py-1 pr-3 text-right tabular-nums">{grouped(h.costBase, 2)}</td>
              <td className="py-1 pr-3 text-right tabular-nums">{grouped(h.costBase.dividedBy(h.quantity), 4)}</td>
              <PriceCells value={values.get(h.securityId)} />
              <td className="py-1 pr-3">{h.firstAcquiredOn}</td>
              <td className="py-1">
                <Link href={`/research/security/${h.securityId}`} className={theses.get(h.securityId) === "broken" ? "font-semibold text-red-600 dark:text-red-400 underline" : "underline"}>
                  {thesisWords(theses, h.securityId)}
                </Link>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function thesisWords(theses: Map<string, Health | null>, securityId: string): string {
  if (!theses.has(securityId)) return "None yet";
  const health = theses.get(securityId);
  return health === "broken" ? "Broken" : health === "watch" ? "On watch" : health === "intact" ? "Intact" : "Written";
}

function PriceCells({ value }: { value: HoldingValue | undefined }) {
  const cell = "py-1 pr-3 text-right tabular-nums";
  if (!value || value.marketValue === null || !value.price) {
    return (
      <>
        <td className={`${cell} text-muted`} colSpan={3}>
          No price yet
        </td>
      </>
    );
  }
  const gain = value.unrealisedGain!;
  return (
    <>
      <td className={cell} title={`Close on ${value.price.date}`}>
        {grouped(value.price.close, 3)} {value.price.currency}
      </td>
      <td className={cell}>{grouped(value.marketValue, 2)}</td>
      <td className={`${cell} ${gain.isNegative() ? "text-red-600 dark:text-red-400" : ""}`}>{grouped(gain, 2)}</td>
    </>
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
    ["Time-weighted return", percent(r.timeWeighted)],
    ["Time-weighted, per year", r.timeWeightedAnnualised ? percent(r.timeWeightedAnnualised) : (r.notes.timeWeightedAnnualised ?? "Not available")],
    ["Money-weighted (XIRR), per year", r.moneyWeighted ? percent(r.moneyWeighted) : (r.notes.moneyWeighted ?? "Not available")],
    ["Volatility, per year", r.risk ? percent(r.risk.volatility) : (r.notes.risk ?? "Not available")],
    [
      "Largest fall",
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
        <div role="note" className="mb-2 rounded border border-amber-500 p-2 text-sm">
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
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted">{label}</dt>
            <dd className="tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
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

function TransactionsTable({ transactions, securities }: { transactions: TransactionRow[]; securities: Map<string, SecurityRow> }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Transactions, oldest first</caption>
        <thead className="text-muted">
          <tr>
            <th className="py-1 pr-3 font-normal">Date</th>
            <th className="py-1 pr-3 font-normal">Type</th>
            <th className="py-1 pr-3 font-normal">Security</th>
            <th className="py-1 pr-3 text-right font-normal">Units</th>
            <th className="py-1 pr-3 text-right font-normal">Price</th>
            <th className="py-1 pr-3 text-right font-normal">Amount</th>
            <th className="py-1 pr-3 text-right font-normal">Fees</th>
            <th className="py-1 pr-3 font-normal">Reference</th>
            <th className="py-1 font-normal">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {transactions.map((t) => (
            <tr key={t.id}>
              <td className="py-1 pr-3 whitespace-nowrap">{t.tradeDate}</td>
              <td className="py-1 pr-3 capitalize">{t.type.replace("_", " ")}</td>
              <td className="py-1 pr-3">
                {t.securityId ? securities.get(t.securityId)?.ticker : ""}
                {(t.type === "takeover" || t.type === "demerger") && t.relatedSecurityId ? ` → ${t.relatedQuantity} ${securities.get(t.relatedSecurityId)?.ticker ?? ""}` : ""}
                {t.type === "split" ? ` ${t.splitFrom} → ${t.splitTo}` : ""}
                {t.type === "demerger" && t.costBasePercent ? ` (${t.costBasePercent}% of cost)` : ""}
              </td>
              <td className="py-1 pr-3 text-right tabular-nums">{t.quantity ?? ""}</td>
              <td className="py-1 pr-3 text-right tabular-nums">{t.price ?? ""}</td>
              <td className="py-1 pr-3 text-right tabular-nums">{t.amount ?? ""}</td>
              <td className="py-1 pr-3 text-right tabular-nums">{t.fees}</td>
              <td className="py-1 pr-3 text-muted">{t.externalReference ?? ""}</td>
              <td className="py-1">
                <form action={deleteTransactionAction}>
                  <input type="hidden" name="id" value={t.id} />
                  <button type="submit" className="text-xs text-muted underline hover:text-red-600 dark:text-red-400" aria-label={`Delete ${t.type} on ${t.tradeDate}`}>
                    Delete
                  </button>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="mt-8 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted">{children}</p>;
}

/** Fixed decimal places with thousands separators, from the exact decimal (no float conversion). */
function grouped(value: Decimal, places: number): string {
  const [whole, fraction] = value.toFixed(places).split(".");
  const sign = whole!.startsWith("-") ? "-" : "";
  const digits = whole!.replace("-", "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${digits}${fraction ? `.${fraction}` : ""}`;
}
