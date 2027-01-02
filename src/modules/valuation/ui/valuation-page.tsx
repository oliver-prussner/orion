import { codeKeys } from "@/lib/ui/code-keys";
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
import { addDays, dateInTimeZone, priceScale, ValuationError, type Decimal, type PlainDate } from "@/core/finance";
import { expectedReturnsNow } from "@/core/portfolio";
import { buyBelowFromExpected } from "@/core/research/opportunity-cards";
import { scenarioValues, type ValuationInputs } from "@/core/valuation/inputs";
import { shortDate } from "@/lib/ui/dates";
import { Empty, PageTitle, PriceScale, Section } from "@/lib/ui/kit";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { percent, shareText } from "./format";
import { earnsTooLittle, expectsText } from "@/core/portfolio/expected-return-words";
import { Problem } from "./problem";
import { PARTS, SecurityView, type Part } from "./security-view";
import { INPUT } from "./styles";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
type Database = ReturnType<typeof getDb>;

export function ValuationPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <div className="page">
      <Suspense fallback={<LoadingScreen parts={["title", "heading", "bars"]} className="flex flex-col gap-6" />}>
        <ValuationContent searchParams={searchParams} />
      </Suspense>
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

const PROPOSED_SHOWN = 6;
/** Prices take turns (D-117), so one a few days old is normal. Past this its date is shown. */
const OLD_PRICE_DAYS = 14;

/** How far the price is below the value, as a fraction of the value; null when the value is not above zero. */
const marginOf = (value: Decimal, price: Decimal) => (value.greaterThan(0) ? value.minus(price).dividedBy(value) : null);

const widestFirst = (a: { margin: Decimal | null }, b: { margin: Decimal | null }) => (a.margin && b.margin ? b.margin.comparedTo(a.margin) : a.margin ? -1 : b.margin ? 1 : 0);

/** A draft's most likely value; null when its inputs can no longer be valued. */
function draftValue(inputs: ValuationInputs): Decimal | null {
  try {
    return scenarioValues(inputs).base;
  } catch (error) {
    if (error instanceof ValuationError) return null;
    throw error;
  }
}

async function AllValuations({ db, userId }: { db: Database; userId: string }) {
  const valuations = valuationsRepository(db, userId);
  const [latest, expected, policy, waiting] = await Promise.all([
    valuations.listLatest(),
    valuations.latestExpectedReturns(),
    investmentPolicyRepository(db, userId).effective(),
    valuationDraftsRepository(db, userId).pending(),
  ]);
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const [prices, waitingFor, returns] = await Promise.all([
    pricesRepository(db).latestCloses([...new Set([...latest, ...waiting].map((v) => v.securityId))]),
    securityMasterRepository(db).findByIdsWithExchange([...new Set(waiting.map((d) => d.securityId))]),
    expectedReturnsNow(db, userId, latest.map((v) => v.securityId), today),
  ]);
  const priceLine = (close: { close: Decimal; currency: string; date: PlainDate } | null) =>
    close ? `price ${shareText(close.close, close.currency)}${close.date < addDays(today, -OLD_PRICE_DAYS) ? `, ${shortDate(close.date, today)}` : ""}` : "no price yet";

  const proposed = waiting.map((d) => {
    const close = prices.get(d.securityId) ?? null;
    const comparable = close !== null && close.currency === d.inputs.currency;
    const value = draftValue(d.inputs);
    return { d, close, comparable, value, margin: comparable && value ? marginOf(value, close.close) : null };
  });
  proposed.sort(widestFirst);
  const cut = proposed.length <= PROPOSED_SHOWN + 1 ? proposed.length : PROPOSED_SHOWN;
  const proposedRow = ({ d, close, comparable, value, margin }: (typeof proposed)[number]) => (
    <li key={d.id}>
      <Link href={`/valuation?security=${d.securityId}&draft=${d.id}`} className="flex items-start justify-between gap-3 py-3 leading-snug">
        <span className="min-w-0">
          <span className="block font-semibold">
            {waitingFor.get(d.securityId)?.name ?? "A company"} <span className="text-[0.84375rem] font-normal text-muted">{waitingFor.get(d.securityId)?.ticker}</span>
          </span>
          <span className="mt-0.5 block text-[0.84375rem]">
            {value ? <Standing margin={margin} comparable={comparable} priced={close !== null} /> : <span className="text-muted">These inputs give no value. Open it to see why.</span>}
          </span>
        </span>
        <span className="shrink-0 text-right tabular-nums">
          <span className="block font-semibold">{value ? shareText(value, d.inputs.currency) : "No value"}</span>
          <span className="mt-0.5 block text-[0.84375rem] text-muted">{priceLine(close)}</span>
        </span>
      </Link>
    </li>
  );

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
      // Below zero when the price is above the most likely value.
      margin: comparable ? marginOf(v.baseValuePerShare, close.close) : null,
      marks: comparable ? priceScale(close.close, { low: v.lowValuePerShare, base: v.baseValuePerShare, high: v.highValuePerShare }, buyBelow) : null,
    };
  });
  // The widest margin first; companies that can't be compared go last.
  rows.sort(widestFirst);

  const compared = rows.filter((r) => r.margin);
  const valuationRow = ({ v, close, comparable, margin, marks }: (typeof rows)[number]) => (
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
                      <span className="mt-0.5 block text-[0.84375rem] text-muted">{priceLine(close)}</span>
                    </span>
                  </span>
                  {marks && (
                    <span className="mt-3 block">
                      <PriceScale marks={marks} small />
                    </span>
                  )}
                  <span className="mt-2 block text-[0.84375rem]">
                    <Standing margin={margin} comparable={comparable} priced={close !== null} expects={comparable ? returns.get(v.securityId)?.expectedReturn : null} asks={policy.requiredReturnPercent} suggested={policy.versionNumber === 0} />
                  </span>
                </Link>
              </li>
            );

  return (
    <div className="flex flex-col gap-7">
      <PageTitle title="What companies are worth" back={{ href: "/more", label: "More" }}>What each company is worth, and how far its price is from that.</PageTitle>
      {waiting.length > 0 && (
        <section aria-labelledby="waiting-heading" className="card p-4 pb-1 text-[0.9375rem]">
          <span className="rounded bg-attention-surface px-2 py-0.5 text-[0.8125rem] font-semibold text-attention-ink">Waiting for you</span>
          <h2 id="waiting-heading" className="mt-2 text-lg font-semibold">
            {waiting.length} proposed {waiting.length === 1 ? "valuation" : "valuations"} to check
          </h2>
          <ul aria-label="Proposed valuations" className="mt-1 divide-y divide-border">
            {proposed.slice(0, cut).map(proposedRow)}
          </ul>
          {cut < proposed.length && (
            <details className="border-t border-border">
              <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-accent">Show {proposed.length - cut} more</summary>
              <ul aria-label="More proposed valuations" className="divide-y divide-border border-t border-border">
                {proposed.slice(cut).map(proposedRow)}
              </ul>
            </details>
          )}
        </section>
      )}
      <Section title="Your valuations">
        {rows.length === 0 ? (
          <Empty>No valuations yet. Start one below.</Empty>
        ) : (
          <>
            <ul aria-label="Latest valuation of each company" className="card divide-y divide-border px-4">
              {(compared.length > 0 ? compared : rows).map(valuationRow)}
            </ul>
            {compared.length > 0 && compared.length < rows.length && (
              <details className="mt-2">
                <summary className="flex min-h-11 cursor-pointer items-center px-1 text-[0.9375rem] font-semibold text-accent">{rows.length - compared.length} with no price to compare</summary>
                <ul aria-label="Valuations with no price to compare" className="card divide-y divide-border px-4">
                  {rows.filter((r) => !r.margin).map(valuationRow)}
                </ul>
              </details>
            )}
          </>
        )}
      </Section>
      <Section title="Value a company">
        <StartForm />
      </Section>
    </div>
  );
}

/**
 * "Price is 30.7% below its value. The valuation expects about 18.0% a year over 3 years." A price just under the value still
 * earns less than ollie asks for, so green needs both.
 */
function Standing({ margin, comparable, priced, expects, asks = null, suggested = false }: { margin: Decimal | null; comparable: boolean; priced: boolean; expects?: Decimal | null; asks?: Decimal | null; suggested?: boolean }) {
  if (!margin) return <span className="text-muted">{priced && !comparable ? "The price and the value are in different currencies." : priced ? "Nothing to compare: the most likely value is not above zero." : "Compares once a price arrives."}</span>;
  const short = expects ? earnsTooLittle(expects, asks) : false;
  const standing = `Price is ${percent(margin.abs())} ${margin.isNegative() ? "above" : "below"} its value`;
  return (
    <>
      <span className={margin.isNegative() ? "text-negative" : short ? "" : "text-positive"}>{standing}</span>
      {expects && (
        <span className="block text-muted">
          {expectsText(expects, asks, suggested)}
        </span>
      )}
    </>
  );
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
        <input name="code" {...codeKeys} required maxLength={6} placeholder="BHP" className={`${INPUT} uppercase`} />
      </label>
      <button type="submit" className="btn-primary col-span-full whitespace-nowrap">
        Open valuation
      </button>
    </form>
  );
}
