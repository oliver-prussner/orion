import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { signedInUser } from "@/core/auth/server";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { databaseConfigured, getDb } from "@/core/db/server";
import { allocationBy, concentration, dateInTimeZone, type AllocationRow } from "@/core/finance";
import { portfolioSnapshot, type AccountSnapshot } from "@/core/portfolio";
import { allocationHoldings, type AllocationHolding } from "../services/allocation";
import { ExposureTable, grouped, marketName, Notice, typeName } from "./exposure-table";

/** Allocation and concentration (roadmap B5, issue #37), from today's valued holdings. */
export function AllocationPage() {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm">
        <Link href="/portfolio" className="underline">
          Portfolio
        </Link>
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Allocation</h1>
      <p className="mt-2 text-muted">
        Where your money sits by holding, market, currency and type, and how concentrated it is. Based on the latest closing prices; holdings without a price are left out.
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <AllocationContent />
      </Suspense>
    </section>
  );
}

async function AllocationContent() {
  await connection();
  if (!databaseConfigured()) return <Notice>The database is not connected in this environment, so there is nothing to show yet.</Notice>;
  const user = await signedInUser();
  if (!user) return <Notice>Please sign in again.</Notice>;

  const db = getDb();
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const snapshot = await portfolioSnapshot(db, user.id, today);
  if (snapshot.accounts.length === 0) return <Notice>No accounts yet. Add an account on the Portfolio page first.</Notice>;

  const ids = [...new Set(snapshot.accounts.flatMap((a) => (a.valuation?.holdings ?? []).map((h) => h.securityId)))];
  const securities = await securityMasterRepository(db).findByIdsWithExchange(ids);
  const healthy = snapshot.accounts.filter((a) => !a.problem);
  const bases = new Set(healthy.map((a) => a.account.baseCurrency));
  const combined = healthy.length > 1 && bases.size === 1;

  return (
    <div className="mt-8 flex flex-col gap-12">
      {combined && <AllocationSection id="all" title="All accounts" base={[...bases][0]!} accounts={healthy} securities={securities} />}
      {snapshot.accounts.map((account) =>
        account.problem ? (
          <article key={account.account.id} aria-labelledby={`alloc-${account.account.id}`}>
            <h2 id={`alloc-${account.account.id}`} className="text-xl font-semibold">
              {account.account.name}
            </h2>
            <Notice>The holdings cannot be worked out until the ledger problem on the Portfolio page is fixed.</Notice>
          </article>
        ) : (
          <AllocationSection
            key={account.account.id}
            id={account.account.id}
            title={account.account.name}
            base={account.account.baseCurrency}
            accounts={[account]}
            securities={securities}
          />
        ),
      )}
    </div>
  );
}

function AllocationSection({
  id,
  title,
  base,
  accounts,
  securities,
}: {
  id: string;
  title: string;
  base: string;
  accounts: AccountSnapshot[];
  securities: Map<string, { ticker: string; name: string; currency: string; type: string; exchangeCode: string }>;
}) {
  const headingId = `alloc-${id}`;
  const { holdings, unpriced } = allocationHoldings(accounts, securities);
  const byHolding = allocationBy(holdings, (h) => h.ticker);
  const c = concentration(byHolding.map((r) => r.value));

  return (
    <article aria-labelledby={headingId} className="flex flex-col gap-8">
      <h2 id={headingId} className="text-xl font-semibold">
        {title} <span className="text-sm font-normal text-muted">{base}</span>
      </h2>
      {holdings.length === 0 || !c ? (
        <Notice>No priced holdings here yet, so there is nothing to show.</Notice>
      ) : (
        <>
          {unpriced.length > 0 && <p className="text-sm text-muted">Left out because they have no recent price: {unpriced.join(", ")}.</p>}

          <div>
            <h3 className="mb-2 font-medium">Concentration</h3>
            <dl className="grid gap-4 text-sm sm:grid-cols-3">
              <Figure label="Largest holding" value={`${grouped(c.largest.times(100), 1)}%`} note={byHolding[0]!.key} />
              <Figure label="Five largest holdings" value={`${grouped(c.topFive.times(100), 1)}%`} note={c.holdings <= 5 ? "That is all of them." : `Of ${c.holdings} holdings.`} />
              <Figure
                label="Effective number of holdings"
                value={grouped(c.effectiveHoldings, 1)}
                note={`Your ${c.holdings} holdings spread risk like ${grouped(c.effectiveHoldings, 1)} equal-sized ones.`}
              />
            </dl>
          </div>

          <ExposureTable caption={`By holding (value in ${base})`} rows={byHolding} valueHeading={`Value (${base})`} />

          <div className="grid gap-6 sm:grid-cols-3">
            <ExposureTable caption="By market" rows={by(holdings, (h) => marketName(h.country))} />
            <ExposureTable caption="By currency" rows={by(holdings, (h) => h.currency)} />
            <ExposureTable caption="By type" rows={by(holdings, (h) => typeName(h.type))} />
          </div>
        </>
      )}
    </article>
  );
}

const by = (holdings: AllocationHolding[], key: (h: AllocationHolding) => string): AllocationRow[] => allocationBy(holdings, key);

function Figure({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-lg border border-border p-4">
      <dt className="text-muted">{label}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums">{value}</dd>
      <dd className="mt-1 text-muted">{note}</dd>
    </div>
  );
}
