import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { databaseConfigured } from "@/core/db/server";
import { COMPANY_TAX_RATE, dateInTimeZone, exactPriceText, priceText, type Decimal, type IncomeView } from "@/core/finance";
import { loadIncome, loadMissingDividends, recentlyRecordedDividends, type MissingDividend } from "@/core/portfolio";
import { requireUserDb } from "@/core/auth/require-user-db";
import { recordDividendsAction } from "./dividend-actions";
import { shortDate } from "@/lib/ui/dates";
import { Fold, PageTitle, Section, Tag } from "@/lib/ui/kit";
import { PhoneTable } from "@/lib/ui/phone-table";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { incomeMonths } from "../services/income-months";
import { grouped, Notice } from "./exposure-table";
import { NoTrades, nothingTraded } from "./no-trades";
import { IncomeMonths } from "./income-months";
import { IncomeTotal } from "./income-total";

const percent = (value: Decimal | null) => (value === null ? "–" : `${value.times(100).toDecimalPlaces(2, 4).toFixed(2)}%`);
const dollars = (value: Decimal) => `$${grouped(value, 0)}`;

/** Dividend income: received, expected, franking, yields and a 12-month calendar. */
export function IncomePage() {
  return (
    <section className="page">
      <PageTitle title="Dividends" back={{ href: "/portfolio", label: "Portfolio" }}>
        What your dividends paid, and what should come next.
      </PageTitle>
      <Suspense fallback={<LoadingScreen parts={["figure", 6]} />}>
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
  if (nothingTraded(report.snapshot)) return <NoTrades hasAccount={report.snapshot.accounts.length > 0}>Your dividends show here once your trades are in.</NoTrades>;
  const ids = [...new Set(report.views.flatMap((v) => v.view.holdings.map((h) => h.securityId)))];
  const [securities, missing, recorded] = await Promise.all([
    securityMasterRepository(db).findByIds(ids),
    loadMissingDividends(db, user.id, today, report.snapshot),
    recentlyRecordedDividends(db, user.id, report.snapshot, new Date(new Date().getTime() - RECORDED_SHOWN_MS)),
  ]);
  const ticker = (id: string) => securities.get(id)?.ticker ?? "?";

  return (
    <div className="mt-6 flex flex-col gap-10">
      {report.accountsWithProblems.length > 0 && (
        <Notice>Left out until the trade that does not add up is fixed in Trades: {report.accountsWithProblems.join(", ")}.</Notice>
      )}
      {recorded.count > 0 && (
        <p id="recorded-dividends" role="status" className="card border-positive px-4 py-3 text-sm">
          <strong className="text-base text-positive">
            Done: {recorded.count} {recorded.count === 1 ? "dividend" : "dividends"} recorded this week
          </strong>
          , {recorded.cash.map((c) => priceText(c.amount, c.currency)).join(" and ")} in all. Your income and returns now include {recorded.count === 1 ? "it" : "them"}. Each is on the{" "}
          <Link href="/portfolio/trades" className="underline">
            Trades
          </Link>{" "}
          page, where you can delete one that is wrong.
        </p>
      )}
      <MissingDividends rows={missing} />
      {report.dividendsNotLoaded.length > 0 && (
        <Notice>
          Orion has not read the dividend history of {report.dividendsNotLoaded.map(ticker).sort().join(", ")} yet, so the figures below leave their dividends out. It reads ASX shares on
          Sunday mornings and US shares every morning.
        </Notice>
      )}
      {report.views.map(({ baseCurrency, accountNames, view }) => (
        <IncomeSection key={baseCurrency} title={accountNames.join(", ")} currency={baseCurrency} view={view} ticker={ticker} />
      ))}
      <Fold summary="How this is worked out">
        <p className="max-w-prose text-sm text-muted">
        Franking credits on expected dividends assume the {COMPANY_TAX_RATE.times(100).toString()}% company tax rate; companies on the 25% base
        rate frank at 25%, so their credits are a little lower. Received franking credits are as entered from your statements. Expected amounts
        are before any foreign withholding tax. Declared dividends and dividend history come from EODHD (checked weekly) where Orion has them,
        otherwise from your own ledger.
        </p>
      </Fold>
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
    <section aria-labelledby="missing-dividends" className="card p-4">
      <Tag tone="attention">Waiting for you</Tag>
      <h2 id="missing-dividends" className="mt-2 text-lg font-semibold">
        {rows.length === 1 ? "1 dividend to add" : `${rows.length} dividends to add`}
      </h2>
      <p className="mt-1 text-sm text-muted">Paid on shares you held, but CommSec&apos;s files leave dividends out. Untick any you didn&apos;t get as cash, such as one reinvested in new shares.</p>
      <form action={recordDividendsAction} aria-label="Record dividends" className="mt-2">
        <ul className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.key}>
              <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2.5 text-[0.9375rem]">
                <input type="checkbox" name="key" value={r.key} defaultChecked className="mt-0.5" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="font-semibold">{r.ticker}</span>
                    <span className="figure">
                      {priceText(r.cash, r.currency)}
                    </span>
                  </span>
                  <span className="block text-[0.84375rem] text-muted">
                    {shortDate(r.payDate)} {r.payDate.slice(0, 4)}: {grouped(r.units, 0)} units at {exactPriceText(r.perShare, r.currency)}
                    {r.frankingCredit && !r.frankingCredit.isZero() && `, franking credit $${grouped(r.frankingCredit, 2)}`}
                    {several && `, ${r.accountName}`}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <button type="submit" className="btn-primary mt-3 w-full sm:w-auto">
          Add the ticked dividends
        </button>
      </form>
    </section>
  );
}

function IncomeSection({ title, currency, view, ticker }: { title: string; currency: string; view: IncomeView; ticker: (id: string) => string }) {
  const headingId = `income-${currency}`;
  return (
    <article aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-lg font-semibold">
        {title} <span className="text-sm font-normal text-muted">{currency}</span>
      </h2>
      <div className="grid grid-cols-1 items-start gap-7 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <IncomeTotal
            unit={currency}
            periods={[
              {
                id: "next",
                label: "Next 12 months",
                heading: "Expected in cash",
                cash: dollars(view.expected.cash),
                franking: dollars(view.expected.franking),
                grossedUp: dollars(view.expected.grossedUp),
                note: `${dollars(view.expected.declared)} is declared by the companies. ${dollars(view.expected.estimated)} is an estimate from last year's dividends.`,
              },
              {
                id: "last",
                label: "Last 12 months",
                heading: "Received in cash",
                cash: dollars(view.received.cash),
                franking: dollars(view.received.franking),
                grossedUp: dollars(view.received.grossedUp),
                note: "From the dividends recorded in your trades.",
              },
            ]}
          />
          <dl aria-label="Yields" className="card grid grid-cols-3 divide-x divide-border py-3 text-center">
            {[
              { label: "Yield", value: view.yield },
              { label: "With credits", value: view.grossedUpYield },
              { label: "On what you paid", value: view.yieldOnCost },
            ].map((y) => (
              <div key={y.label} className="flex flex-col-reverse justify-end px-2">
                <dt className="text-xs text-muted">{y.label}</dt>
                <dd className="figure text-lg font-medium">{percent(y.value)}</dd>
              </div>
            ))}
          </dl>
          {view.notes.map((n) => (
            <p key={n} className="text-sm text-muted">
              {n}
            </p>
          ))}
        </div>
        <Section title="When it arrives">
          <IncomeMonths months={incomeMonths(view, ticker)} />
        </Section>
      </div>
      <div className="mt-4">
        <Section title="By holding">
          <PhoneTable
            label="Income by holding"
            columns={["Holding", "Expected", "Yield", "With credits", "On cost", "Received", "Credits"]}
            rows={view.holdings.map((h) => ({
              id: h.securityId,
              cells: [
                ticker(h.securityId),
                dollars(h.expected),
                percent(h.yield),
                percent(h.grossedUpYield),
                percent(h.yieldOnCost),
                dollars(h.received),
                dollars(h.expectedFranking),
              ],
              detail: h.note ?? (h.estimated ? "Includes estimates from last year's dividends." : "All of it is declared by the company."),
            }))}
          />
        </Section>
      </div>
    </article>
  );
}
