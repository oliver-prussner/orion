import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  SECTORS,
  sectorsRepository,
  type Sector,
} from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { databaseConfigured } from "@/core/db/server";
import {
  allocationBy,
  concentration,
  dateInTimeZone,
  type AllocationRow,
} from "@/core/finance";
import { portfolioSnapshot, type AccountSnapshot } from "@/core/portfolio";
import {
  allocationHoldings,
  type AllocationHolding,
} from "../services/allocation";
import { setSectorAction } from "./actions";
import {
  ExposureTable,
  grouped,
  marketName,
  Notice,
  typeName,
} from "./exposure-table";
import { requireUserDb } from "@/core/auth/require-user-db";
import { weightedClassificationsRepository, type ClassificationTree } from "@/core/db/repositories/weighted-classifications";
import { classifiedAllocation } from "@/core/finance";
import { ClassifiedTable } from "./classified-table";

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
        Where your money sits by holding, sector, market, currency and type, and
        how concentrated it is. Based on the latest closing prices; holdings
        without a price are left out.
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <AllocationContent />
      </Suspense>
    </section>
  );
}

async function AllocationContent() {
  await connection();
  if (!databaseConfigured())
    return (
      <Notice>
        The database is not connected in this environment, so there is nothing
        to show yet.
      </Notice>
    );
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;

  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const snapshot = await portfolioSnapshot(db, user.id, today);
  if (snapshot.accounts.length === 0)
    return (
      <Notice>
        No accounts yet. Add an account on the Portfolio page first.
      </Notice>
    );

  const ids = [
    ...new Set(
      snapshot.accounts.flatMap((a) =>
        (a.valuation?.holdings ?? []).map((h) => h.securityId),
      ),
    ),
  ];
  const [securities, sectors, trees] = await Promise.all([
    securityMasterRepository(db).findByIdsWithExchange(ids),
    sectorsRepository(db, user.id).forSecurities(ids),
    weightedClassificationsRepository(db, user.id).list(),
  ]);
  const healthy = snapshot.accounts.filter((a) => !a.problem);
  const bases = new Set(healthy.map((a) => a.account.baseCurrency));
  const combined = healthy.length > 1 && bases.size === 1;

  return (
    <div className="mt-8 flex flex-col gap-12">
      {combined && (
        <AllocationSection
          id="all"
          title="All accounts"
          base={[...bases][0]!}
          accounts={healthy}
          securities={securities}
          sectors={sectors}
          trees={trees}
        />
      )}
      {snapshot.accounts.map((account) =>
        account.problem ? (
          <article
            key={account.account.id}
            aria-labelledby={`alloc-${account.account.id}`}
          >
            <h2
              id={`alloc-${account.account.id}`}
              className="text-xl font-semibold"
            >
              {account.account.name}
            </h2>
            <Notice>
              The holdings cannot be worked out until the ledger problem on the
              Portfolio page is fixed.
            </Notice>
          </article>
        ) : (
          <AllocationSection
            key={account.account.id}
            id={account.account.id}
            title={account.account.name}
            base={account.account.baseCurrency}
            accounts={[account]}
            securities={securities}
            sectors={sectors}
            trees={trees}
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
  sectors,
  trees,
}: {
  trees: ClassificationTree[];
  id: string;
  title: string;
  base: string;
  accounts: AccountSnapshot[];
  securities: Map<
    string,
    {
      ticker: string;
      name: string;
      currency: string;
      type: string;
      exchangeCode: string;
    }
  >;
  sectors: Map<string, Sector>;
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
        <Notice>
          No priced holdings here yet, so there is nothing to show.
        </Notice>
      ) : (
        <>
          {unpriced.length > 0 && (
            <p className="text-sm text-muted">
              Left out because they have no recent price: {unpriced.join(", ")}.
            </p>
          )}

          <div>
            <h3 className="mb-2 font-medium">Concentration</h3>
            <dl className="grid gap-4 text-sm sm:grid-cols-3">
              <Figure
                label="Largest holding"
                value={`${grouped(c.largest.times(100), 1)}%`}
                note={byHolding[0]!.key}
              />
              <Figure
                label="Five largest holdings"
                value={`${grouped(c.topFive.times(100), 1)}%`}
                note={
                  c.holdings <= 5
                    ? "That is all of them."
                    : `Of ${c.holdings} holdings.`
                }
              />
              <Figure
                label="Effective number of holdings"
                value={grouped(c.effectiveHoldings, 1)}
                note={`Your ${c.holdings} holdings spread risk like ${grouped(c.effectiveHoldings, 1)} equal-sized ones.`}
              />
            </dl>
          </div>

          <ExposureTable
            caption={`By holding (value in ${base})`}
            rows={byHolding}
            valueHeading={`Value (${base})`}
          />

          <div className="grid gap-6 sm:grid-cols-2">
            <ExposureTable
              caption="By sector"
              rows={by(holdings, (h) => sectors.get(h.securityId) ?? NOT_SET)}
            />
            <ExposureTable
              caption="By market"
              rows={by(holdings, (h) => marketName(h.country))}
            />
            <ExposureTable
              caption="By currency"
              rows={by(holdings, (h) => h.currency)}
            />
            <ExposureTable
              caption="By type"
              rows={by(holdings, (h) => typeName(h.type))}
            />
          </div>

          <div className="flex flex-col gap-4">
            {trees.map((tree) => (
              <ClassifiedTable key={tree.id} caption={`By ${tree.name.toLowerCase()} (your classification)`} rows={classifiedAllocation(holdings, tree.splits, tree.categories)} />
            ))}
            <p className="text-sm text-muted">
              <Link href="/portfolio/classifications" className="underline">
                Your classifications
              </Link>{" "}
              split holdings across your own categories, such as commodity or region, with targets.
            </p>
          </div>

          {id !== "all" && (
            <SectorForms
              headingId={headingId}
              holdings={holdings}
              sectors={sectors}
            />
          )}
        </>
      )}
    </article>
  );
}

const NOT_SET = "Sector not set";

/** One small form per holding to set its sector. Sectors are per security, so they apply in every account. */
function SectorForms({
  headingId,
  holdings,
  sectors,
}: {
  headingId: string;
  holdings: AllocationHolding[];
  sectors: Map<string, Sector>;
}) {
  const unique = [
    ...new Map(holdings.map((h) => [h.securityId, h])).values(),
  ].sort((a, b) => a.ticker.localeCompare(b.ticker));
  return (
    <details
      className="rounded-lg border border-border p-4"
      open={unique.some((h) => !sectors.has(h.securityId))}
    >
      <summary
        className="cursor-pointer font-medium"
        id={`${headingId}-sectors`}
      >
        Sectors
      </summary>
      <p className="mt-2 text-sm text-muted">
        No free data source gives sectors for ASX companies, so set them here,
        or import a CommSec watchlist download that holds these companies on the
        Watchlists page: its Sector column fills any sector not yet set. They
        use the 11 GICS sector names and apply to the company in every account.
      </p>
      <ul className="mt-3 flex flex-col gap-2">
        {unique.map((h) => (
          <li key={h.securityId}>
            <form
              action={setSectorAction}
              className="flex flex-wrap items-center gap-2 text-sm"
            >
              <input type="hidden" name="securityId" value={h.securityId} />
              <span className="w-20 font-medium" aria-hidden="true">
                {h.ticker}
              </span>
              <select
                name="sector"
                aria-label={`Sector of ${h.ticker}`}
                defaultValue={sectors.get(h.securityId) ?? ""}
                className="rounded border border-border bg-transparent px-2 py-1"
              >
                <option value="">Not set</option>
                {SECTORS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="rounded border border-border px-2 py-1"
                aria-label={`Save sector of ${h.ticker}`}
              >
                Save
              </button>
            </form>
          </li>
        ))}
      </ul>
    </details>
  );
}

const by = (
  holdings: AllocationHolding[],
  key: (h: AllocationHolding) => string,
): AllocationRow[] => allocationBy(holdings, key);

function Figure({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note: string;
}) {
  return (
    <div className="rounded-lg border border-border p-4">
      <dt className="text-muted">{label}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums">{value}</dd>
      <dd className="mt-1 text-muted">{note}</dd>
    </div>
  );
}
