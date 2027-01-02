import { codeKeys } from "@/lib/ui/code-keys";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { dateInTimeZone, priceText, type Decimal, type Exposure, type FitResult, type PlainDate, type PolicyRuleResult } from "@/core/finance";
import { loadPurchaseFit, roomText, type PurchaseFit } from "@/core/portfolio";
import { parseFitAmount } from "../services/fit";
import { RULE_LABELS } from "../services/policy";
import { FIT_EXCHANGES } from "@/lib/company-links";
import { Empty, PageTitle, Section } from "@/lib/ui/kit";
import { shortDate } from "@/lib/ui/dates";
import { ShareBar } from "@/lib/ui/share-bar";
import { grouped, marketName, Notice } from "./exposure-table";
import { Verdict } from "./verdict";
import { requireUserDb } from "@/core/auth/require-user-db";
import { LoadingScreen } from "@/lib/ui/loading-screen";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const input = "w-full min-w-0 rounded border border-border bg-transparent px-2 py-1.5 text-sm";

/** Portfolio fit (Stage C decision quality, issue #190): what the portfolio would look like after a purchase. */
export function FitPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="page">
      <PageTitle title="What if I buy this?" back={{ href: "/portfolio", label: "Portfolio" }}>
        See the most you can add within your own limits, or try an amount to see what it does to your mix. A great company can still be a poor addition if you already own plenty like it.
      </PageTitle>
      <Suspense fallback={<LoadingScreen parts={["form"]} />}>
        <FitContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function FitContent({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;
  const params = await searchParams;
  const code = (first(params.code) ?? "").trim().toUpperCase();
  const exchange = FIT_EXCHANGES.find((e) => e === first(params.exchange)) ?? "ASX";
  const parsedAmount = parseFitAmount(first(params.amount));

  const form = (
    <form method="get" aria-label="Try a purchase" className="card grid grid-cols-2 items-end gap-3 p-4 sm:grid-cols-[1fr_1fr_1fr_auto]">
      <label className="flex min-w-0 flex-col gap-1 text-sm">
        Code
        <input name="code" {...codeKeys} required maxLength={8} defaultValue={code} placeholder="e.g. BHP" className={`${input} uppercase`} />
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-sm">
        Exchange
        <select name="exchange" defaultValue={exchange} className={input}>
          {FIT_EXCHANGES.map((e) => (
            <option key={e}>{e}</option>
          ))}
        </select>
      </label>
      <label className="col-span-2 flex min-w-0 flex-col gap-1 text-sm sm:col-span-1">
        Amount to add
        <input name="amount" inputMode="decimal" defaultValue={first(params.amount) ?? ""} placeholder="Empty for the most" className={`${input} figure`} />
      </label>
      <button type="submit" className="btn-primary col-span-2 sm:col-span-1">
        Check
      </button>
    </form>
  );
  if (!code) return <div className="mt-6">{form}</div>;
  if (parsedAmount && "error" in parsedAmount) return <Result form={form}><Notice>{parsedAmount.error}</Notice></Result>;

  const master = securityMasterRepository(db);
  const security = (await master.findActive(exchange, [code])).get(code);
  if (!security) return <Result form={form}><Notice>{code} on {exchange} is not in Orion yet. Add it to a watchlist or enter a trade first.</Notice></Result>;

  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const checked = await loadPurchaseFit(db, user.id, { ...security, exchangeCode: exchange }, parsedAmount?.amount ?? null, today);
  if (checked.status === "mixed-currencies") return <Result form={form}><Notice>Your accounts use different base currencies, which this check does not combine yet.</Notice></Result>;

  return (
    <Result form={form}>
      <Room code={security.ticker} checked={checked} today={today} />
      {checked.fit && parsedAmount && <FitTables fit={checked.fit} code={security.ticker} amount={priceText(parsedAmount.amount, checked.currency)} suggestedPolicy={checked.suggestedPolicy} />}
      {checked.unpriced.length > 0 && <p className="text-sm text-muted">Left out because they have no recent price: {checked.unpriced.join(", ")}.</p>}
      {checked.skipped.length > 0 && <p className="text-sm text-muted">Left out until their trades add up: {checked.skipped.join(", ")}.</p>}
    </Result>
  );
}

/** The most that fits within ollie's own limits (D-200). */
function Room({ code, checked, today }: { code: string; checked: Extract<PurchaseFit, { status: "checked" }>; today: PlainDate }) {
  const { headline, lines } = roomText(code, checked);
  const { units } = checked;
  return (
    <Section title="How much fits">
      <div className="card p-4">
        <p className="text-xl leading-snug font-semibold">{headline}</p>
        {units && units.count.greaterThan(0) && (
          <p className="mt-1 text-sm text-muted">
            That is {grouped(units.count, 0)} {units.count.equals(1) ? "share" : "shares"} at {priceText(units.price, checked.currency)}, the close on {shortDate(units.priceDate, today)}.
          </p>
        )}
        {lines.length > 0 && (
          <ul aria-label="What each limit leaves" className="mt-3 flex flex-col gap-1.5 border-t border-border pt-3 text-[0.9375rem]">
            {lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-sm text-muted">Worked out from {checked.suggestedPolicy ? "the limits Orion suggests" : "your own limits"}, with new money. It is the most that fits, not an amount to aim for.</p>
      </div>
    </Section>
  );
}

function Result({ form, children }: { form: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mt-6 flex flex-col gap-7">
      {form}
      {children}
    </div>
  );
}

const pct = (v: Decimal) => `${grouped(v, 1).replace("-", "\u2212")}%`;

function FitTables({ fit, code, amount, suggestedPolicy }: { fit: FitResult; code: string; amount: string; suggestedPolicy: boolean }) {
  const rows: [string, Exposure][] = [
    [code, fit.weight],
    ...(fit.sector ? ([[fit.sector.key, fit.sector]] as [string, Exposure][]) : []),
    [marketName(fit.country.key), fit.country],
    [`Held in ${fit.currency.key}`, fit.currency],
  ];
  const largest = fit.concentrationBefore?.largest.times(100) ?? null;
  return (
    <div className="grid grid-cols-1 items-start gap-7 lg:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-3">
        <h2 className="text-lg font-semibold">
          Adding {amount} of {code}
        </h2>
        <div className="card p-4">
          <Headline fit={fit} />
          <ul aria-label="Share of your portfolio, before and after" className="mt-4 flex flex-col gap-4">
            {rows.map(([label, e]) => (
              <li key={label}>
                <ShareBar label={<span className="font-semibold">{label}</span>} value={<Change before={pct(e.before)} after={pct(e.after)} />} share={e.after.toNumber()} was={e.before.toNumber()} />
              </li>
            ))}
          </ul>
          <dl className="mt-4 divide-y divide-border border-t border-border text-[0.9375rem]">
            <div className="flex min-h-11 items-center justify-between gap-3">
              <dt className="text-muted">Largest holding</dt>
              <dd className="figure">
                <Change before={largest ? pct(largest) : "–"} after={pct(fit.concentrationAfter.largest.times(100))} />
              </dd>
            </div>
            <div className="flex min-h-11 items-center justify-between gap-3">
              <dt className="text-muted">Spreads risk like this many equal holdings</dt>
              <dd className="figure shrink-0">
                <Change before={fit.concentrationBefore ? grouped(fit.concentrationBefore.effectiveHoldings, 1) : "–"} after={grouped(fit.concentrationAfter.effectiveHoldings, 1)} />
              </dd>
            </div>
          </dl>
          <p className="mt-3 text-sm text-muted">
            {!fit.sector ? (
              <>
                No sector is recorded for {code}. Set one in{" "}
                <Link href="/portfolio/allocation" className="underline">
                  Allocation
                </Link>{" "}
                to see that change too.
              </>
            ) : fit.sector.before.isZero() ? (
              `Adds a sector you don't own yet (${fit.sector.key}), which your rules favour.`
            ) : (
              `You already own ${fit.sector.key}: ${pct(fit.sector.before)} of the portfolio now.`
            )}
          </p>
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-7">
        <Section
          title="Your rules"
          action={
            <Link href="/portfolio/policy" className="tap font-semibold text-accent">
              {suggestedPolicy ? "Review Orion's suggestion" : "Change them"}
            </Link>
          }
        >
          {fit.policyAfter.length === 0 ? (
            <Empty>Your rules set no limits on one company, one sector or speculative ideas.</Empty>
          ) : (
            <ul aria-label="Your rules after this purchase" className="card divide-y divide-border px-4">
              {fit.policyAfter.map((r) => (
                <li key={r.rule} className="flex items-start justify-between gap-3 py-3 text-[0.9375rem]">
                  <span>
                    <span className="block font-semibold">{RULE_LABELS[r.rule]}</span>
                    <span className="block text-[0.84375rem] text-muted">{ruleDetail(fit, r)}</span>
                  </span>
                  {r.status === "holds" ? <Verdict tone="good">Fine</Verdict> : r.status === "breaks" ? <Verdict tone="bad">{fit.newlyBroken.includes(r.rule) ? "Would break" : "Already over"}</Verdict> : <Verdict tone="plain">Not known</Verdict>}
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Expected return">
          <Returns fit={fit} code={code} />
        </Section>
      </div>
    </div>
  );
}

function Headline({ fit }: { fit: FitResult }) {
  const broken = fit.newlyBroken.length;
  const over = fit.policyAfter.filter((r) => r.status === "breaks").length - broken;
  const unknown = fit.policyAfter.filter((r) => r.status === "unknown").length;
  const [text, tone] =
    broken > 0
      ? [`Would break ${broken} of your rules`, "text-negative"]
      : over > 0
        ? [`Breaks nothing new, but you are already over ${over === 1 ? "a limit" : `${over} limits`}`, "text-negative"]
        : unknown > 0
          ? ["Breaks no rule Orion can check", ""]
          : fit.policyAfter.length > 0
            ? ["Fits all of your rules", "text-positive"]
            : ["You have no limits to check this against", ""];
  return <p className={`text-xl leading-snug font-semibold ${tone}`}>{text}</p>;
}

function Change({ before, after }: { before: string; after: string }) {
  return (
    <>
      <span className="sr-only">from </span>
      <span className="text-muted">{before}</span>
      <span aria-hidden className="mx-1.5 text-muted">
        →
      </span>
      <span className="sr-only"> to </span>
      <span className="font-medium">{after}</span>
    </>
  );
}

function ruleDetail(fit: FitResult, r: PolicyRuleResult): string {
  const limit = `Limit ${pct(r.limitPercent)}`;
  if (r.status === "unknown") return `${limit}. Not recorded for ${r.offenders.join(", ")}`;
  if (r.status === "breaks") return `${limit}. ${r.offenders.join(", ")}${r.actualPercent ? ` would be ${pct(r.actualPercent)}` : ""}`;
  const back = fit.policyBefore.some((b) => b.rule === r.rule && b.status === "breaks");
  return back ? `${limit}. This brings you back within it` : `${limit}${r.actualPercent ? `, at ${pct(r.actualPercent)} after this` : ""}`;
}

function Returns({ fit, code }: { fit: FitResult; code: string }) {
  const r = fit.returns;
  if (r.status === "unknown_candidate") return <Empty>Not known yet. {code} needs a valuation with bad, middle and good cases before it can be compared with what you own.</Empty>;
  return (
    <div className="card p-4">
      <p>
        <span className="figure-lg text-[1.75rem] font-medium">{pct(r.candidate.times(100))}</span> <span className="text-muted">a year</span>
      </p>
      <p className="mt-1 text-sm text-muted">
        An estimate from the latest valuation.
        {r.holdings && ` What you own averages ${pct(r.holdings.times(100))}, counting the ${grouped(r.coveredPercent, 0)}% of it that has a valuation.`}
        {r.meetsRequired !== null && (r.meetsRequired ? " It clears the return you require." : " It falls short of the return you require.")}
      </p>
      {r.worseHoldings.length > 0 && <p className="mt-2 text-sm">Expected to beat {r.worseHoldings.map((h) => `${h.label} (${pct(h.expectedReturn.times(100))})`).join(", ")}, which you already own.</p>}
    </div>
  );
}
