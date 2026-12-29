import { CompanyGlide } from "@/lib/ui/company-glide";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { pricesRepository } from "@/core/db/repositories/prices";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import type { getDb } from "@/core/db/server";
import { priceScale, type Decimal } from "@/core/finance";
import { buyBelowFromExpected } from "@/core/research/opportunity-cards";
import { shortDate } from "@/lib/ui/dates";
import { Empty, PageTitle, PriceScale, Section } from "@/lib/ui/kit";
import { percent, shareText } from "./format";
import { Problem } from "./problem";
import { PARTS, SecurityView, type Part } from "./security-view";
import { INPUT } from "./styles";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
type Database = ReturnType<typeof getDb>;

export function ValuationPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <div className="page">
      <Suspense fallback={<Waiting />}>
        <ValuationContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function Waiting() {
  return (
    <div role="status" aria-label="Loading" className="flex flex-col gap-4">
      <span className="waiting h-8 w-40" />
      <span className="waiting mt-2 h-24 w-full" />
      <span className="waiting h-24 w-full" />
      <span className="waiting h-24 w-full" />
    </div>
  );
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function ValuationContent({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Problem>{ctx.message}</Problem>;
  const { db, user } = ctx;
  const params = await searchParams;
  const part = PARTS.find((p): p is Part => p === first(params.show));

  const versionId = first(params.version);
  if (versionId && UUID.test(versionId)) {
    const version = await valuationsRepository(db, user.id).getVersion(versionId);
    if (!version) return <Problem>That valuation version was not found.</Problem>;
    return <SecurityView securityId={version.securityId} shownVersion={version} userId={user.id} part={part} />;
  }

  let securityId = first(params.security);
  const code = first(params.code)?.trim().toUpperCase();
  if (!securityId && code) {
    const exchange = first(params.exchange) ?? "ASX";
    const found = (await securityMasterRepository(db).findActive(exchange, [code])).get(code);
    if (!found) {
      return (
        <Problem action={<StartForm />}>
          {code} on {exchange} is not in Orion yet. Add it from a watchlist or the portfolio first, then value it here.
        </Problem>
      );
    }
    securityId = found.id;
  }
  if (!securityId || !UUID.test(securityId)) return <AllValuations db={db} userId={user.id} />;
  const draftId = first(params.draft);
  const method = first(params.method);
  return (
    <SecurityView
      securityId={securityId}
      shownVersion={null}
      userId={user.id}
      part={part}
      peersError={first(params.peersError)}
      comparablesError={first(params.comparablesError)}
      draftId={draftId && UUID.test(draftId) ? draftId : undefined}
      method={method === "risked_nav" || method === "dcf" ? method : undefined}
    />
  );
}

async function AllValuations({ db, userId }: { db: Database; userId: string }) {
  const valuations = valuationsRepository(db, userId);
  const [latest, expected, policy, waiting] = await Promise.all([
    valuations.listLatest(),
    valuations.latestExpectedReturns(),
    investmentPolicyRepository(db, userId).effective(),
    valuationDraftsRepository(db, userId).pending(),
  ]);
  const [prices, waitingFor] = await Promise.all([
    pricesRepository(db).latestCloses(latest.map((v) => v.securityId)),
    securityMasterRepository(db).findByIdsWithExchange([...new Set(waiting.map((d) => d.securityId))]),
  ]);

  const rows = latest.map((v) => {
    const close = prices.get(v.securityId) ?? null;
    const comparable = close !== null && close.currency === v.currency;
    const e = expected.get(v.securityId);
    const buy = e ? buyBelowFromExpected(e, policy.requiredReturnPercent) : null;
    const buyBelow = buy && buy.currency === v.currency && buy.price.isPositive() ? buy.price : null;
    return {
      v,
      close,
      comparable,
      // Below zero when the price is above the base value.
      margin: comparable && v.baseValuePerShare.isPositive() && !v.baseValuePerShare.isZero() ? v.baseValuePerShare.minus(close.close).dividedBy(v.baseValuePerShare) : null,
      marks: comparable ? priceScale(close.close, { low: v.lowValuePerShare, base: v.baseValuePerShare, high: v.highValuePerShare }, buyBelow) : null,
    };
  });
  // The widest margin first; companies that can't be compared go last.
  rows.sort((a, b) => (a.margin && b.margin ? b.margin.comparedTo(a.margin) : a.margin ? -1 : b.margin ? 1 : 0));

  return (
    <div className="flex flex-col gap-7">
      <PageTitle title="What companies are worth" back={{ href: "/more", label: "More" }}>What each company is worth, and how far its price is from that.</PageTitle>
      {waiting.length > 0 && (
        <section aria-labelledby="waiting-heading" className="card p-4 pb-1 text-[0.9375rem]">
          <span className="rounded bg-attention-surface px-2 py-0.5 text-[0.8125rem] font-semibold text-attention-ink">Waiting for you</span>
          <h2 id="waiting-heading" className="mt-2 text-lg font-semibold">
            {waiting.length} proposed {waiting.length === 1 ? "valuation" : "valuations"} to check
          </h2>
          <ul className="mt-1 divide-y divide-border">
            {waiting.map((d) => {
              const sec = waitingFor.get(d.securityId);
              return (
                <li key={d.id}>
                  <Link href={`/valuation?security=${d.securityId}&draft=${d.id}`} className="block py-3 leading-snug">
                    <span className="block font-semibold">{sec?.name ?? "A company"}</span>
                    <span className="mt-0.5 block text-[0.84375rem] text-muted">
                      {sec && `${sec.exchangeCode}:${sec.ticker}. `}
                      {d.source}, {shortDate(d.createdAt.toISOString().slice(0, 10))}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <Section title="Your valuations">
        {rows.length === 0 ? (
          <Empty>No valuations yet. Start one below.</Empty>
        ) : (
          <ul aria-label="Latest valuation of each company" className="card divide-y divide-border px-4">
            {rows.map(({ v, close, comparable, margin, marks }) => (
              <li key={v.id}>
                <Link href={`/valuation?version=${v.id}`} className="-mx-2 block rounded-lg px-2 py-3.5 text-[0.9375rem] leading-snug hover:bg-surface/60">
                  <span className="flex items-start justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block font-semibold">
                        <CompanyGlide id={v.securityId} part="name" text={v.securityName} />
                      </span>
                      <span className="mt-0.5 block text-[0.84375rem] text-muted">
                        {v.exchangeCode}:{v.ticker}, version {v.versionNumber}, {shortDate(v.asOf)} {v.asOf.slice(0, 4)}
                      </span>
                    </span>
                    <span className="shrink-0 text-right tabular-nums">
                      <span className="block font-semibold">{shareText(v.baseValuePerShare, v.currency)}</span>
                      <span className="mt-0.5 block text-[0.84375rem] text-muted">{close ? `price ${shareText(close.close, close.currency)}` : "no price yet"}</span>
                    </span>
                  </span>
                  {marks && (
                    <span className="mt-3 block">
                      <PriceScale marks={marks} small />
                    </span>
                  )}
                  <span className="mt-2 block text-[0.84375rem]">
                    <Standing margin={margin} comparable={comparable} priced={close !== null} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Value a company">
        <StartForm />
      </Section>
    </div>
  );
}

/** "Price is 30.7% below its value." */
function Standing({ margin, comparable, priced }: { margin: Decimal | null; comparable: boolean; priced: boolean }) {
  if (!margin) return <span className="text-muted">{priced && !comparable ? "The price and the value are in different currencies." : priced ? "Nothing to compare: the base value is zero." : "Compares once a price arrives."}</span>;
  if (margin.isNegative()) return <span className="text-negative">Price is {percent(margin.abs())} above its value</span>;
  return <span className="text-positive">Price is {percent(margin)} below its value</span>;
}

function StartForm() {
  return (
    <form action="/valuation" className="card grid grid-cols-2 items-end gap-3 p-4 md:flex">
      <label className="flex min-w-0 flex-col gap-1 text-sm md:w-40">
        Exchange
        <select name="exchange" defaultValue="ASX" className={INPUT}>
          <option value="ASX">ASX</option>
          <option value="NASDAQ">NASDAQ</option>
          <option value="NYSE">NYSE</option>
        </select>
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-sm md:w-40">
        Code
        <input name="code" required maxLength={6} autoComplete="off" placeholder="BHP" className={`${INPUT} uppercase`} />
      </label>
      <button type="submit" className="btn-primary col-span-full">
        Open valuation
      </button>
    </form>
  );
}
