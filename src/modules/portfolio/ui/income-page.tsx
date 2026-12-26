import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { databaseConfigured } from "@/core/db/server";
import { COMPANY_TAX_RATE, dateInTimeZone, type Decimal, type IncomeView } from "@/core/finance";
import { loadIncome, loadMissingDividends, recentlyRecordedDividends, type MissingDividend } from "@/core/portfolio";
import { requireUserDb } from "@/core/auth/require-user-db";
import { recordDividendsAction } from "./dividend-actions";
import { grouped, Notice } from "./exposure-table";

const cell = "py-1 pr-3 text-right tabular-nums";
const head = "py-1 pr-3 text-right font-normal";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function percent(value: Decimal | null): string {
  return value === null ? "–" : `${value.times(100).toDecimalPlaces(2, 4).toFixed(2)}%`;
}

function monthName(month: string): string {
  const [y, m] = month.split("-");
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

/** Dividend income: received, expected, franking, yields and a 12-month calendar. */
export function IncomePage() {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm">
        <Link href="/portfolio" className="underline">
          Portfolio
        </Link>
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Income</h1>
      <p className="mt-2 text-muted">
        Dividends received over the last 12 months and expected over the next 12, with franking credits, grossed-up yield and yield on cost.
        Expected payments are either declared by the company or estimated from last year&apos;s dividends, and each one says which.
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <IncomeContent />
      </Suspense>
    </section>
  );
}

async function IncomeContent() {
  await connection();
  if (!databaseConfigured()) return <Notice>The database is not connected in this environment, so there is nothing to show yet.</Notice>;
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;

  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const report = await loadIncome(db, user.id, today);
  if (report.snapshot.accounts.length === 0) return <Notice>No accounts yet. Add an account on the Portfolio page first.</Notice>;
  const ids = [...new Set(report.views.flatMap((v) => v.view.holdings.map((h) => h.securityId)))];
  const [securities, missing, recorded] = await Promise.all([
    securityMasterRepository(db).findByIds(ids),
    loadMissingDividends(db, user.id, today, report.snapshot),
    recentlyRecordedDividends(db, user.id, report.snapshot, new Date(new Date().getTime() - RECORDED_SHOWN_MS)),
  ]);
  const ticker = (id: string) => securities.get(id)?.ticker ?? "?";

  return (
    <div className="mt-8 flex flex-col gap-12">
      {report.accountsWithProblems.length > 0 && (
        <Notice>Left out until the ledger problem on the Portfolio page is fixed: {report.accountsWithProblems.join(", ")}.</Notice>
      )}
      {recorded.count > 0 && (
        <p id="recorded-dividends" role="status" className="rounded-lg border border-emerald-600 bg-surface px-4 py-3 text-sm">
          <strong className="text-base">
            Done: {recorded.count} {recorded.count === 1 ? "dividend" : "dividends"} recorded this week
          </strong>
          , {recorded.cash.map((c) => `${c.currency} ${grouped(c.amount, 2)}`).join(" and ")} in all. Your income and returns now include {recorded.count === 1 ? "it" : "them"}. Each is on the{" "}
          <Link href="/portfolio" className="underline">
            Portfolio
          </Link>{" "}
          page, where you can delete one that is wrong.
        </p>
      )}
      <MissingDividends rows={missing} />
      {report.dividendsNotLoaded.length > 0 && (
        <Notice>
          Orion has not read the dividend history of {report.dividendsNotLoaded.map(ticker).sort().join(", ")} yet, so the figures below leave their dividends out. It reads it on Sunday
          mornings.
        </Notice>
      )}
      {report.views.map(({ baseCurrency, accountNames, view }) => (
        <IncomeSection key={baseCurrency} title={accountNames.join(", ")} currency={baseCurrency} view={view} ticker={ticker} />
      ))}
      <p className="text-xs text-muted">
        Franking credits on expected dividends assume the {COMPANY_TAX_RATE.times(100).toString()}% company tax rate; companies on the 25% base
        rate frank at 25%, so their credits are a little lower. Received franking credits are as entered from your statements. Expected amounts
        are before any foreign withholding tax. Declared dividends and dividend history come from EODHD (checked weekly) where Orion has them,
        otherwise from your own ledger.
      </p>
    </div>
  );
}

/** How long the page keeps saying what was recorded. */
const RECORDED_SHOWN_MS = 7 * 24 * 3600 * 1000;

/** Dividends paid on shares ollie held that the ledger does not have, with one button to record them (D-061). */
function MissingDividends({ rows }: { rows: readonly MissingDividend[] }) {
  if (rows.length === 0) return null;
  const several = new Set(rows.map((r) => r.accountId)).size > 1;
  return (
    <section aria-labelledby="missing-dividends">
      <h2 id="missing-dividends" className="text-xl font-semibold">
        Dividends not recorded yet
      </h2>
      <p className="mb-3 mt-1 text-sm text-muted">
        These were paid on shares you held, but trade files from CommSec do not include dividends. Orion worked out each amount from the units you held and the dividend a share. Untick any you
        did not get as cash, such as one reinvested in new shares.
      </p>
      <form action={recordDividendsAction} aria-label="Record dividends" className="text-sm">
        <ul className="flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.key}>
              <label className="flex items-start gap-2">
                <input type="checkbox" name="key" value={r.key} defaultChecked className="mt-1" />
                <span>
                  <span className="font-medium">
                    {r.ticker}: {r.currency} {grouped(r.cash, 2)}
                  </span>{" "}
                  paid {r.payDate}
                  <span className="block text-xs text-muted">
                    {grouped(r.units, 0)} units x {r.currency} {r.perShare.toFixed()}
                    {r.frankingCredit && `, franking credit ${grouped(r.frankingCredit, 2)}`}
                    {several && `, ${r.accountName}`}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <button type="submit" className="mt-3 rounded border border-border px-3 py-1.5">
          Record the ticked dividends
        </button>
      </form>
    </section>
  );
}

function IncomeSection({ title, currency, view, ticker }: { title: string; currency: string; view: IncomeView; ticker: (id: string) => string }) {
  const headingId = `income-${currency}`;
  return (
    <article aria-labelledby={headingId} className="flex flex-col gap-8">
      <h2 id={headingId} className="text-xl font-semibold">
        {title} <span className="text-sm font-normal text-muted">{currency}</span>
      </h2>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Income summary</caption>
          <thead className="text-muted">
            <tr>
              <th className="py-1 pr-3 font-normal"><span className="sr-only">Period</span></th>
              <th className={head}>Cash ({currency})</th>
              <th className={head}>Franking credits</th>
              <th className={head}>Grossed up</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row" className="py-1 pr-3 text-left font-normal">
                Received, last 12 months
              </th>
              <td className={cell}>{grouped(view.received.cash, 2)}</td>
              <td className={cell}>{grouped(view.received.franking, 2)}</td>
              <td className={cell}>{grouped(view.received.grossedUp, 2)}</td>
            </tr>
            <tr>
              <th scope="row" className="py-1 pr-3 text-left font-normal">
                Expected, next 12 months
              </th>
              <td className={cell}>{grouped(view.expected.cash, 2)}</td>
              <td className={cell}>{grouped(view.expected.franking, 2)}</td>
              <td className={cell}>{grouped(view.expected.grossedUp, 2)}</td>
            </tr>
          </tbody>
        </table>
        <p className="mt-2 text-sm">
          Of the expected cash, {grouped(view.expected.declared, 2)} is declared and {grouped(view.expected.estimated, 2)} is an estimate. Yield{" "}
          {percent(view.yield)}, grossed up {percent(view.grossedUpYield)}, on cost {percent(view.yieldOnCost)} (expected income over today&apos;s
          value or over what you paid).
        </p>
        {view.notes.map((n) => (
          <p key={n} className="text-sm text-muted">
            {n}
          </p>
        ))}
      </div>

      <div className="overflow-x-auto">
        <h3 className="mb-2 font-medium">By holding</h3>
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Income by holding</caption>
          <thead className="text-muted">
            <tr>
              <th className="py-1 pr-3 font-normal">Holding</th>
              <th className={head}>Received</th>
              <th className={head}>Expected</th>
              <th className={head}>Franking (expected)</th>
              <th className={head}>Yield</th>
              <th className={head}>Grossed-up yield</th>
              <th className={head}>Yield on cost</th>
              <th className="py-1 font-normal">Basis</th>
            </tr>
          </thead>
          <tbody>
            {view.holdings.map((h) => (
              <tr key={h.securityId}>
                <td className="py-1 pr-3 font-medium">{ticker(h.securityId)}</td>
                <td className={cell}>{grouped(h.received, 2)}</td>
                <td className={cell}>{grouped(h.expected, 2)}</td>
                <td className={cell}>{grouped(h.expectedFranking, 2)}</td>
                <td className={cell}>{percent(h.yield)}</td>
                <td className={cell}>{percent(h.grossedUpYield)}</td>
                <td className={cell}>{percent(h.yieldOnCost)}</td>
                <td className="py-1 text-muted">{h.note ?? (h.estimated ? "Includes estimates" : "Declared")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="overflow-x-auto">
        <h3 className="mb-2 font-medium">Next 12 months by month paid</h3>
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Income calendar</caption>
          <thead className="text-muted">
            <tr>
              <th className="py-1 pr-3 font-normal">Month</th>
              <th className={head}>Declared</th>
              <th className={head}>Estimated</th>
              <th className={head}>Franking credits</th>
            </tr>
          </thead>
          <tbody>
            {view.calendar.map((m, i) => (
              <tr key={m.month}>
                <td className="py-1 pr-3">
                  {monthName(m.month)}
                  {i === 0 ? " (from tomorrow)" : i === view.calendar.length - 1 ? " (to the same day)" : ""}
                </td>
                <td className={cell}>{grouped(m.declared, 2)}</td>
                <td className={cell}>{grouped(m.estimated, 2)}</td>
                <td className={cell}>{grouped(m.franking, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="overflow-x-auto">
        <h3 className="mb-2 font-medium">Expected payments</h3>
        {view.payments.length === 0 ? (
          <p className="text-sm text-muted">No dividends expected from the dividends Orion knows about.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Expected dividend payments</caption>
            <thead className="text-muted">
              <tr>
                <th className="py-1 pr-3 font-normal">Paid</th>
                <th className="py-1 pr-3 font-normal">Holding</th>
                <th className="py-1 pr-3 font-normal">Ex-date</th>
                <th className={head}>Per share</th>
                <th className={head}>Units</th>
                <th className={head}>Cash ({currency})</th>
                <th className={head}>Franking</th>
                <th className="py-1 font-normal">Basis and source</th>
              </tr>
            </thead>
            <tbody>
              {view.payments.map((p) => (
                <tr key={`${p.securityId}-${p.exDate}-${p.basis}`}>
                  <td className="py-1 pr-3">
                    {p.payDate}
                    {p.payDateUnknown ? " (ex-date; pay date not published)" : ""}
                  </td>
                  <td className="py-1 pr-3 font-medium">{ticker(p.securityId)}</td>
                  <td className="py-1 pr-3">{p.exDate}</td>
                  <td className={cell}>
                    {grouped(p.perShare, 4)} {p.currency}
                  </td>
                  <td className={cell}>{grouped(p.units, 0)}</td>
                  <td className={cell}>{grouped(p.cash, 2)}</td>
                  <td className={cell}>{grouped(p.frankingCredit, 2)}</td>
                  <td className={p.basis === "estimate" ? "py-1 italic text-muted" : "py-1"}>{p.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </article>
  );
}
