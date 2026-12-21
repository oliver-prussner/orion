import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { databaseConfigured } from "@/core/db/server";
import { dateInTimeZone, type CapitalGainsSummary, type Decimal } from "@/core/finance";
import { loadCapitalGains } from "@/core/portfolio";
import { requireUserDb } from "@/core/auth/require-user-db";
import { grouped, Notice } from "./exposure-table";

const cell = "py-1 pr-3 text-right tabular-nums";
const head = "py-1 pr-3 text-right font-normal";

function money(value: Decimal, negativeClass = true): React.ReactNode {
  return <span className={negativeClass && value.isNegative() ? "text-red-600 dark:text-red-400" : undefined}>{grouped(value, 2)}</span>;
}

/** Capital gains by Australian financial year from the FIFO ledger. A calculation, not tax advice. */
export function CapitalGainsPage() {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm">
        <Link href="/portfolio" className="underline">
          Portfolio
        </Link>
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Capital gains</h1>
      <p className="mt-2 text-muted">
        Realised gains and losses by financial year (1 July to 30 June), which sales qualify for the 12-month discount, losses carried forward,
        and holdings that will soon qualify.
      </p>
      <p role="note" className="mt-2 rounded-lg border border-border px-4 py-3 text-sm">
        This is a calculation to check with your accountant, not tax advice. It uses first-in, first-out parcels in each account, the 50%
        discount for individuals, and applies losses to gains without the discount first. It does not know about losses from before your first
        transaction in Orion, other assets, or exemptions.
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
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
  if (report.snapshot.accounts.length === 0) return <Notice>No accounts yet. Add an account on the Portfolio page first.</Notice>;
  const ids = [
    ...new Set(report.summaries.flatMap((s) => [...s.summary.years.flatMap((y) => y.disposals.map((d) => d.securityId)), ...s.summary.nearingDiscount.map((p) => p.securityId)])),
  ];
  const securities = await securityMasterRepository(db).findByIds(ids);
  const ticker = (id: string) => securities.get(id)?.ticker ?? "?";

  return (
    <div className="mt-8 flex flex-col gap-12">
      {report.accountsWithProblems.length > 0 && (
        <Notice>Left out until the ledger problem on the Portfolio page is fixed: {report.accountsWithProblems.join(", ")}.</Notice>
      )}
      {report.summaries.map((s) => (
        <Section key={s.baseCurrency} title={s.accountNames.join(", ")} currency={s.baseCurrency} summary={s.summary} ticker={ticker} />
      ))}
    </div>
  );
}

function Section({ title, currency, summary, ticker }: { title: string; currency: string; summary: CapitalGainsSummary; ticker: (id: string) => string }) {
  const headingId = `cgt-${currency}`;
  const years = [...summary.years].reverse();
  return (
    <article aria-labelledby={headingId} className="flex flex-col gap-8">
      <h2 id={headingId} className="text-xl font-semibold">
        {title} <span className="text-sm font-normal text-muted">{currency}</span>
      </h2>

      <div className="overflow-x-auto">
        <h3 className="mb-2 font-medium">By financial year</h3>
        {years.length === 0 ? (
          <p className="text-sm text-muted">No sales yet, so no capital gains or losses.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Capital gains by financial year</caption>
            <thead className="text-muted">
              <tr>
                <th className="py-1 pr-3 font-normal">Year to 30 June</th>
                <th className={head}>Gains held 12+ months</th>
                <th className={head}>Other gains</th>
                <th className={head}>Losses</th>
                <th className={head}>Losses brought forward (used)</th>
                <th className={head}>Net capital gain</th>
                <th className={head}>Losses carried forward</th>
              </tr>
            </thead>
            <tbody>
              {years.map((y) => (
                <tr key={y.financialYear}>
                  <td className="py-1 pr-3">
                    FY{y.financialYear}
                    {y.financialYear === summary.currentFinancialYear ? " (so far)" : ""}
                  </td>
                  <td className={cell}>{grouped(y.discountableGains, 2)}</td>
                  <td className={cell}>{grouped(y.otherGains, 2)}</td>
                  <td className={cell}>{grouped(y.losses, 2)}</td>
                  <td className={cell}>
                    {grouped(y.lossesBroughtForward, 2)} ({grouped(y.lossesBroughtForwardUsed, 2)})
                  </td>
                  <td className={`${cell} font-medium`}>{grouped(y.netCapitalGain, 2)}</td>
                  <td className={cell}>{grouped(y.lossesCarriedForward, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="overflow-x-auto">
        <h3 className="mb-2 font-medium">Holdings that qualify for the discount within 90 days</h3>
        {summary.nearingDiscount.length === 0 ? (
          <p className="text-sm text-muted">None: every parcel you hold is either already past 12 months or more than 90 days away.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Parcels nearing the 12-month discount</caption>
            <thead className="text-muted">
              <tr>
                <th className="py-1 pr-3 font-normal">Holding</th>
                <th className="py-1 pr-3 font-normal">Bought</th>
                <th className="py-1 pr-3 font-normal">Qualifies from</th>
                <th className={head}>Days to go</th>
                <th className={head}>Units</th>
                <th className={head}>Cost base</th>
                <th className={head}>Gain at today&apos;s price</th>
              </tr>
            </thead>
            <tbody>
              {summary.nearingDiscount.map((p) => (
                <tr key={`${p.securityId}-${p.acquiredOn}-${p.quantity.toString()}`}>
                  <td className="py-1 pr-3 font-medium">{ticker(p.securityId)}</td>
                  <td className="py-1 pr-3">{p.acquiredOn}</td>
                  <td className="py-1 pr-3">{p.eligibleOn}</td>
                  <td className={cell}>{p.daysToGo}</td>
                  <td className={cell}>{grouped(p.quantity, 0)}</td>
                  <td className={cell}>{grouped(p.costBase, 2)}</td>
                  <td className={cell}>{p.unrealisedGain === null ? "No price" : money(p.unrealisedGain)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-1 text-xs text-muted">Selling a parcel with a gain before its date means no 50% discount on that gain.</p>
      </div>

      {years
        .filter((y) => y.disposals.length > 0)
        .map((y) => (
          <div key={y.financialYear} className="overflow-x-auto">
            <h3 className="mb-2 font-medium">Sales in FY{y.financialYear}</h3>
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{`Parcels sold in FY${y.financialYear}`}</caption>
              <thead className="text-muted">
                <tr>
                  <th className="py-1 pr-3 font-normal">Holding</th>
                  <th className="py-1 pr-3 font-normal">Bought</th>
                  <th className="py-1 pr-3 font-normal">Sold</th>
                  <th className={head}>Units</th>
                  <th className={head}>Cost base</th>
                  <th className={head}>Proceeds</th>
                  <th className={head}>Gain or loss</th>
                  <th className="py-1 font-normal">12-month discount</th>
                </tr>
              </thead>
              <tbody>
                {y.disposals.map((d, i) => (
                  <tr key={`${d.saleEventId}-${d.sourceEventId}-${i}`}>
                    <td className="py-1 pr-3 font-medium">{ticker(d.securityId)}</td>
                    <td className="py-1 pr-3">{d.acquiredOn}</td>
                    <td className="py-1 pr-3">{d.disposedOn}</td>
                    <td className={cell}>{grouped(d.quantity, 0)}</td>
                    <td className={cell}>{grouped(d.costBase, 2)}</td>
                    <td className={cell}>{grouped(d.proceeds, 2)}</td>
                    <td className={cell}>{money(d.gain)}</td>
                    <td className="py-1">{d.gain.isNegative() ? "Loss" : d.discountEligible ? "Yes" : "No, held under 12 months"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </article>
  );
}
