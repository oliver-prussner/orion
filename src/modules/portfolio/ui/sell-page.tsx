import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import { dateInTimeZone, type Decimal, type PlainDate } from "@/core/finance";
import { loadSaleCheck, RANKING_YEARS, saleHurdle, saleText, sellableHoldings, type SaleCheck } from "@/core/portfolio";
import { companyHref } from "@/lib/company-links";
import { shortDate } from "@/lib/ui/dates";
import { PageTitle, Section } from "@/lib/ui/kit";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { parseSellUnits } from "../services/sell";
import { TaxRateForm } from "./tax-rate-form";
import { grouped, Notice } from "./exposure-table";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const input = "w-full min-w-0 rounded border border-border bg-transparent px-2 py-1.5 text-sm";

const yearly = (v: Decimal) => `${grouped(v.times(100), 1).replace("-", "\u2212")}%`;

/** What a sale would bring in, the tax on it, what waiting saves and what it does to the limits (D-201). */
export function SellPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="page">
      <PageTitle title="What if I sell this?" back={{ href: "/portfolio", label: "Portfolio" }}>
        See the gain, the tax and what it does to your limits before you sell. A calculation to check with your accountant, not tax advice.
      </PageTitle>
      <Suspense fallback={<LoadingScreen parts={["form"]} />}>
        <SellContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function SellContent({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;
  const params = await searchParams;
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const holdings = await sellableHoldings(db, user.id, today);
  if (holdings.length === 0) return <Notice>You hold nothing yet, so there is nothing to sell.</Notice>;
  const asked = (first(params.holding) ?? "").trim().toUpperCase();
  const security = holdings.find((h) => `${h.exchangeCode}:${h.ticker}` === asked);
  const units = parseSellUnits(first(params.units));

  return (
    <div className="mt-6 flex flex-col gap-7">
      <form method="get" aria-label="Try a sale" className="card grid grid-cols-2 items-end gap-3 p-4 sm:grid-cols-[1fr_1fr_auto]">
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          What you hold
          <select name="holding" required defaultValue={security ? asked : ""} className={input}>
            <option value="" disabled>
              Choose
            </option>
            {holdings.map((h) => (
              <option key={h.id} value={`${h.exchangeCode}:${h.ticker}`}>
                {h.ticker}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          Shares to sell
          <input name="units" inputMode="decimal" defaultValue={first(params.units) ?? ""} placeholder="Empty for all" className={`${input} figure`} />
        </label>
        <button type="submit" className="btn-primary col-span-2 sm:col-span-1">
          Check
        </button>
      </form>
      {asked && !security && <Notice>You don&apos;t hold {asked}, so there is nothing to check.</Notice>}
      {security && units && "error" in units && <Notice>{units.error}</Notice>}
      {security && !(units && "error" in units) && <Answer ticker={security.ticker} securityId={security.id} check={await loadSaleCheck(db, user.id, security.id, units?.units ?? null, today)} today={today} />}
    </div>
  );
}

function Answer({ ticker, securityId, check, today }: { ticker: string; securityId: string; check: SaleCheck; today: PlainDate }) {
  if (check.status === "not-held") return <Notice>You don&apos;t hold {ticker}, so there is nothing to check.</Notice>;
  if (check.status === "no-price") return <Notice>There is no recent price for {ticker}, so Orion can&apos;t work this out yet.</Notice>;
  if (check.status === "too-many") return <Notice>{check.account} holds {grouped(check.held, check.held.decimalPlaces())} {ticker}. Enter that many or fewer.</Notice>;
  const text = saleText(ticker, check, (d) => shortDate(d, today));
  const hurdle = saleHurdle(check);
  const { expectedReturn: expected, requiredReturnPercent: required } = check;
  return (
    <>
      <div className="card p-4">
        <p className="text-xl leading-snug font-semibold">{text.headline}</p>
        <p className="mt-1 text-sm text-muted">
          {check.priceDate && <>At the close on {shortDate(check.priceDate, today)}, </>}before brokerage, your oldest shares first.
          {check.otherAccounts.length > 0 && ` This counts only what ${check.account} holds; ${check.otherAccounts.join(", ")} also holds some.`}
        </p>
      </div>
      <div className="grid grid-cols-1 items-start gap-7 lg:grid-cols-2">
        <Section title="Tax">
          <Lines label="Tax on this sale" lines={text.tax}>
            {check.taxRatePercent === null && check.effect.tax && !check.effect.tax.addedToTaxableGains.isZero() && (
              <div className="border-t border-border pt-3">
                <TaxRateForm suggested={check.suggestedPolicy} why="To see the tax in dollars, here and wherever a sale is worked out." />
              </div>
            )}
          </Lines>
        </Section>
        {text.wait.length > 0 && (
          <Section title="If you wait">
            <Lines label="What waiting would save" lines={text.wait} />
          </Section>
        )}
        {text.limits.length > 0 && (
          <Section title="Your limits">
            <Lines label="Your limits after this sale" lines={text.limits}>
              <p className="text-sm text-muted">Worked out from {check.suggestedPolicy ? "the limits Orion suggests" : "your own limits"}, with the money kept as cash, which they don&apos;t count.</p>
            </Lines>
          </Section>
        )}
        <Section title="What you would give up">
          <Lines
            label="What you would give up"
            lines={[
              expected === null
                ? `Not known: ${ticker} has no valuation with bad, middle and good cases yet.`
                : `The latest valuation expects about ${yearly(expected)} a year from here.${required ? ` You require ${grouped(required, 1)}%.` : ""} An estimate, not a promise.`,
              ...(hurdle ? [`After the tax, what you buy instead needs about ${yearly(hurdle)} a year over ${RANKING_YEARS} years to match keeping it.`] : []),
            ]}
          >
            <Link href={companyHref(securityId, "decisions")} className="tap self-start text-[0.9375rem] font-semibold text-accent">
              Write down why, if you sell
            </Link>
          </Lines>
        </Section>
      </div>
      {check.unpriced.length > 0 && <p className="text-sm text-muted">Left out of the limits because they have no recent price: {check.unpriced.join(", ")}.</p>}
      {check.skipped.length > 0 && <p className="text-sm text-muted">Left out until their trades add up: {check.skipped.join(", ")}.</p>}
    </>
  );
}

function Lines({ label, lines, children }: { label: string; lines: readonly string[]; children?: React.ReactNode }) {
  return (
    <div className="card flex flex-col gap-3 p-4">
      <ul aria-label={label} className="flex flex-col gap-2 text-[0.9375rem]">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      {children}
    </div>
  );
}
