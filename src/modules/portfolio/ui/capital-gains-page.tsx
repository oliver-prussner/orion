import { connection } from "next/server";
import { Suspense } from "react";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { databaseConfigured } from "@/core/db/server";
import { CGT_REFORM_FROM, dateInTimeZone, isBefore, signedDollars, type CapitalGainsSummary } from "@/core/finance";
import { loadCapitalGains } from "@/core/portfolio";
import { requireUserDb } from "@/core/auth/require-user-db";
import { shortDate } from "@/lib/ui/dates";
import { Empty, Fold, PageTitle, Section } from "@/lib/ui/kit";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { gainsYears } from "../services/gains-view";
import { grouped, Notice } from "./exposure-table";
import { NoTrades, nothingTraded } from "./no-trades";
import { GainsYears } from "./gains-years";
import { TargetBar } from "./target-bar";

/** Capital gains by Australian financial year from the FIFO ledger. A calculation, not tax advice. */
export function CapitalGainsPage() {
  return (
    <section className="page">
      <PageTitle title="Capital gains" back={{ href: "/portfolio", label: "Portfolio" }}>
        <p role="note">What you made and lost on sales, by tax year. A calculation to check with your accountant, not tax advice.</p>
      </PageTitle>
      <Suspense fallback={<LoadingScreen parts={["heading", "figure", 4]} />}>
        <CapitalGainsContent />
      </Suspense>
    </section>
  );
}

async function CapitalGainsContent() {
  await connection();
  if (!databaseConfigured()) return <Notice>The database is not connected in this environment, so there is nothing to show yet.</Notice>;
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;

  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const report = await loadCapitalGains(db, user.id, today);
  if (nothingTraded(report.snapshot)) return <NoTrades hasAccount={report.snapshot.accounts.length > 0}>Your capital gains show here once your trades are in.</NoTrades>;
  const ids = [
    ...new Set(report.summaries.flatMap((s) => [...s.summary.years.flatMap((y) => y.disposals.map((d) => d.securityId)), ...s.summary.nearingDiscount.map((p) => p.securityId)])),
  ];
  const securities = await securityMasterRepository(db).findByIds(ids);
  const ticker = (id: string) => securities.get(id)?.ticker ?? "?";

  return (
    <div className="mt-6 flex flex-col gap-10">
      {report.accountsWithProblems.length > 0 && (
        <Notice>Left out until the trade that does not add up is fixed in Trades: {report.accountsWithProblems.join(", ")}.</Notice>
      )}
      {report.summaries.map((s) => (
        <Gains key={s.baseCurrency} title={s.accountNames.join(", ")} currency={s.baseCurrency} summary={s.summary} ticker={ticker} />
      ))}
      <Fold summary="How this is worked out">
        <p className="max-w-prose text-sm text-muted">
          The law changes on 1 July 2027. What shares gain up to then keeps the 50% discount, even when you sell later. What they gain after it is taxed without the discount: your cost goes up with
          inflation instead, and the tax is at least 30%.{" "}
          <a href="https://www.ato.gov.au/cgtreform" target="_blank" rel="noreferrer" className="underline">
            Tax office: the changes
          </a>
        </p>
        <p className="mt-3 max-w-prose text-sm text-muted">
          The first shares you bought count as the first you sold, in each account. It uses the 50% discount for individuals, and takes losses off gains that don&apos;t get the discount first. It does
          not know about losses from before your first trade in Orion, other assets, or exemptions.
        </p>
      </Fold>
    </div>
  );
}

function Gains({ title, currency, summary, ticker }: { title: string; currency: string; summary: CapitalGainsSummary; ticker: (id: string) => string }) {
  const headingId = `cgt-${currency}`;
  const newRules = summary.years.some((y) => y.disposals.some((d) => !isBefore(d.disposedOn, CGT_REFORM_FROM)));
  const years = gainsYears(summary.years, summary.currentFinancialYear, ticker);
  return (
    <article aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-lg font-semibold">
        {title} <span className="text-sm font-normal text-muted">{currency}</span>
      </h2>
      {newRules && <Notice>Sales since 1 July 2027 fall under new tax rules that Orion does not work out yet. They are shown here under the old rules, so check those with your accountant.</Notice>}
      <div className="grid grid-cols-1 items-start gap-7 lg:grid-cols-2">
        {years.length === 0 ? <Empty>No sales yet, so no capital gains or losses.</Empty> : <GainsYears unit={currency} years={years} />}
        <Section title="Worth waiting for">
          <p className="mb-3 text-sm text-muted">Hold these past 12 months and only half of any gain is taxed. Sell before the date and all of it is.
            {summary.nearingDiscount.some((p) => !isBefore(p.eligibleOn, CGT_REFORM_FROM)) && " For dates from 1 July 2027, that covers what they gain up to 30 June 2027."}
          </p>
          {summary.nearingDiscount.length === 0 ? (
            <Empty>Nothing gets there in the next 90 days. Everything you hold is already past 12 months, or further away.</Empty>
          ) : (
            <ul aria-label="Nearing the 12-month discount" className="card divide-y divide-border px-4">
              {summary.nearingDiscount.map((p) => (
                <li key={`${p.securityId}-${p.acquiredOn}-${p.quantity.toString()}`} className="py-3.5">
                  <div className="flex items-baseline justify-between gap-3 text-[0.9375rem]">
                    <span className="font-semibold">{ticker(p.securityId)}</span>
                    <span className="figure font-medium">
                      {p.daysToGo} {p.daysToGo === 1 ? "day" : "days"} to go
                    </span>
                  </div>
                  <TargetBar share={1 - p.daysToGo / 366} />
                  <p className="mt-2 text-[0.84375rem] text-muted">
                    {grouped(p.quantity, p.quantity.isInteger() ? 0 : 2)} units bought {shortDate(p.acquiredOn, summary.asOf)} for ${grouped(p.costBase, 2)}. Counts from {shortDate(p.eligibleOn, summary.asOf)}.{" "}
                    {p.unrealisedGain === null ? (
                      "No price yet."
                    ) : (
                      <>
                        Today: <span className={signedDollars(p.unrealisedGain) === "$0" ? undefined : p.unrealisedGain.isNegative() ? "text-negative" : "text-positive"}>{signedDollars(p.unrealisedGain)}</span>
                      </>
                    )}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </article>
  );
}
