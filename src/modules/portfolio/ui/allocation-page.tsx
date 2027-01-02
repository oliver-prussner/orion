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
  type Decimal,
} from "@/core/finance";
import { Fold, LinkRow, List, PageTitle, Section } from "@/lib/ui/kit";
import { loadPortfolioRules, overLimitsHeadline, portfolioSnapshot, type AccountSnapshot } from "@/core/portfolio";
import {
  allocationHoldings,
  type AllocationHolding,
} from "../services/allocation";
import { setSectorAction } from "./actions";
import { ShareSwitch, type ShareView } from "./share-switch";
import {
  grouped,
  marketName,
  Notice,
  typeName,
} from "./exposure-table";
import { NoTrades, nothingTraded } from "./no-trades";
import { requireUserDb } from "@/core/auth/require-user-db";
import { weightedClassificationsRepository, type ClassificationTree } from "@/core/db/repositories/weighted-classifications";
import { classifiedAllocation } from "@/core/finance";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { ClassifiedList } from "./classified-list";

/** Allocation and concentration (roadmap B5, issue #37), from today's valued holdings. */
export function AllocationPage() {
  return (
    <section className="page">
      <PageTitle title="Where your money sits" back={{ href: "/portfolio", label: "Portfolio" }}>
        How your holdings are split, and how much rides on one company.
      </PageTitle>
      <Suspense fallback={<LoadingScreen parts={["heading", "figure", "bars"]} />}>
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
  if (nothingTraded(snapshot))
    return (
      <NoTrades hasAccount={snapshot.accounts.length > 0}>Add your trades to see where your money sits.</NoTrades>
    );

  const ids = [
    ...new Set(
      snapshot.accounts.flatMap((a) =>
        (a.valuation?.holdings ?? []).map((h) => h.securityId),
      ),
    ),
  ];
  const [securities, sectors, trees, rules] = await Promise.all([
    securityMasterRepository(db).findByIdsWithExchange(ids),
    sectorsRepository(db, user.id).forSecurities(ids),
    weightedClassificationsRepository(db, user.id).list(),
    loadPortfolioRules(db, user.id, today, snapshot),
  ]);
  const healthy = snapshot.accounts.filter((a) => !a.problem);
  const over = overLimitsHeadline(rules);
  const bases = new Set(healthy.map((a) => a.account.baseCurrency));
  const combined = healthy.length > 1 && bases.size === 1;

  return (
    <div className="mt-6 flex flex-col gap-12">
      {over && (
        <p className="card -mb-5 p-4 text-[0.9375rem]">
          {over}{" "}
          <Link href="/portfolio/policy" className="underline">
            See what it takes to get back
          </Link>
        </p>
      )}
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
              className="text-lg font-semibold"
            >
              {account.account.name}
            </h2>
            <Notice>
              The holdings cannot be worked out until the trade
              that does not add up is fixed in Trades.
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
      <List label="Your own groups">
        <LinkRow opens href="/portfolio/classifications" title="Your own groups" detail="Split holdings by commodity, region or anything else, and set targets" />
      </List>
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
  const names = new Map(holdings.map((h) => [h.ticker, h.name]));
  const view = (viewId: string, label: string, rows: AllocationRow[], name?: (key: string) => string | undefined): ShareView => ({
    id: viewId,
    label,
    caption: `By ${label.toLowerCase()}`,
    rows: rows.map((r) => ({ key: r.key, name: name?.(r.key), share: r.weight.times(100).toNumber(), percent: percent(r.weight), value: `$${grouped(r.value, 0)}` })),
  });

  return (
    <article aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-lg font-semibold">
        {title} <span className="text-sm font-normal text-muted">{base}</span>
      </h2>
      {holdings.length === 0 || !c ? (
        <Notice>No priced holdings here yet, so there is nothing to show.</Notice>
      ) : (
        <div className="grid grid-cols-1 items-start gap-7 lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-7">
            <div className="card p-4">
              <p className="text-sm text-muted">Largest holding</p>
              <p className="mt-1 flex items-baseline gap-2 font-semibold">
                <span className="figure-lg text-[2rem] leading-tight">{percent(c.largest)}</span> <span className="text-base text-muted">in {byHolding[0]!.key}</span>
              </p>
              <div aria-hidden data-motion="grow" className="mt-4 flex h-3 gap-0.5 overflow-hidden rounded-sm">
                {byHolding.map((r, i) => (
                  <span key={r.key} className="bg-foreground" style={{ width: `${r.weight.times(100).toFixed(2)}%`, opacity: Math.max(1 - i * 0.2, 0.2) }} />
                ))}
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-4 text-sm">
                <Figure label="Five largest" value={percent(c.topFive)} note={c.holdings <= 5 ? "That is all of them." : `Of ${c.holdings} holdings.`} />
                <Figure
                  label="Spreads risk like"
                  value={grouped(c.effectiveHoldings, 1)}
                  note={`equal-sized ${c.effectiveHoldings.toFixed(1) === "1.0" ? "holding" : "holdings"}. You own ${c.holdings}.`}
                />
              </dl>
              {unpriced.length > 0 && <p className="mt-4 text-sm text-muted">Left out because they have no recent price: {unpriced.join(", ")}.</p>}
            </div>

            <ShareSwitch
              label={`Group ${title} by`}
              views={[
                view("holding", "Holding", byHolding, (key) => names.get(key)),
                view("sector", "Sector", allocationBy(holdings, (h) => sectors.get(h.securityId) ?? (h.type === "etf" ? FUNDS : NOT_SET))),
                view("market", "Market", allocationBy(holdings, (h) => marketName(h.country))),
                view("currency", "Currency", allocationBy(holdings, (h) => h.currency)),
                view("type", "Type", allocationBy(holdings, (h) => typeName(h.type))),
              ]}
            />
          </div>

          <div className="flex min-w-0 flex-col gap-7">
            {id !== "all" && <SectorForms holdings={holdings} sectors={sectors} />}
            {trees.map((tree) => (
              <Section key={tree.id} title={`By ${tree.name.toLowerCase()}`}>
                <ClassifiedList label={`By ${tree.name.toLowerCase()} (your own groups)`} rows={classifiedAllocation(holdings, tree.splits, tree.categories)} />
              </Section>
            ))}
          </div>
        </div>
      )}
    </article>
  );
}

const NOT_SET = "Sector not set";
const FUNDS = "Funds (many sectors)";
const percent = (fraction: Decimal) => `${grouped(fraction.times(100), 1)}%`;

/** Sectors are per company, so one set here counts in every account. Missing ones are asked for; the rest stay folded. */
function SectorForms({ holdings, sectors }: { holdings: AllocationHolding[]; sectors: Map<string, Sector> }) {
  const companies = [...new Map(holdings.map((h) => [h.securityId, h])).values()].sort((a, b) => a.ticker.localeCompare(b.ticker));
  // A fund spans sectors, so it is never asked for one.
  const missing = companies.filter((h) => !sectors.has(h.securityId) && h.type !== "etf");
  const rest = companies.filter((h) => !missing.includes(h));
  return (
    <div className="flex flex-col gap-3">
      {missing.length > 0 && (
        <Section title={missing.length === 1 ? "1 company needs a sector" : `${missing.length} companies need a sector`}>
          <p className="mb-3 text-sm text-muted">No free source gives sectors for ASX companies. Pick one each, or bring in a CommSec watchlist download, which has them.</p>
          <SectorList companies={missing} sectors={sectors} />
        </Section>
      )}
      {rest.length > 0 && (
        <Fold summary="Change a sector">
          <SectorList companies={rest} sectors={sectors} />
        </Fold>
      )}
    </div>
  );
}

function SectorList({ companies, sectors }: { companies: AllocationHolding[]; sectors: Map<string, Sector> }) {
  return (
    <ul className="flex flex-col gap-3">
      {companies.map((h) => (
        <li key={h.securityId}>
          <form action={setSectorAction} className="grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-2 text-sm">
            <input type="hidden" name="securityId" value={h.securityId} />
            <span className="font-semibold" aria-hidden="true">
              {h.ticker}
            </span>
            <select name="sector" aria-label={`Sector of ${h.ticker}`} defaultValue={sectors.get(h.securityId) ?? ""} className="w-full min-w-0 rounded border border-border bg-transparent px-2 py-1">
              <option value="">Not set</option>
              {SECTORS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <button type="submit" className="rounded border border-border px-3 py-1 font-semibold" aria-label={`Save sector of ${h.ticker}`}>
              Save
            </button>
          </form>
        </li>
      ))}
    </ul>
  );
}

function Figure({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="mt-0.5 figure-lg text-xl font-medium">{value}</dd>
      <dd className="text-muted">{note}</dd>
    </div>
  );
}
