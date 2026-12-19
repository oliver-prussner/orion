import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { signedInUser } from "@/core/auth/server";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { databaseConfigured, getDb } from "@/core/db/server";
import { dateInTimeZone, portfolioFit, type Exposure, type FitResult } from "@/core/finance";
import { expectedReturnsNow, portfolioSnapshot } from "@/core/portfolio";
import { fitPositions, parseFitAmount } from "../services/fit";
import { RULE_LABELS } from "../services/policy";
import { countryOfExchange } from "../services/stress-test";
import { grouped, marketName, Notice } from "./exposure-table";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const EXCHANGES = ["ASX", "NASDAQ", "NYSE"] as const;
const input = "rounded border border-border bg-transparent px-2 py-1.5 text-sm";

/** Portfolio fit (Stage C decision quality, issue #190): what the portfolio would look like after a purchase. */
export function FitPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm">
        <Link href="/portfolio" className="underline">
          Portfolio
        </Link>
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">What if I add this?</h1>
      <p className="mt-2 text-muted">
        How a purchase would change your weights, exposures, concentration and investment policy limits, using today&apos;s values. A great company can still be a poor
        addition if it piles onto what you already own.
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <FitContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function FitContent({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  if (!databaseConfigured()) return <Notice>The database is not connected in this environment, so there is nothing to show yet.</Notice>;
  const user = await signedInUser();
  if (!user) return <Notice>Please sign in again.</Notice>;
  const params = await searchParams;
  const code = (first(params.code) ?? "").trim().toUpperCase();
  const exchange = EXCHANGES.find((e) => e === first(params.exchange)) ?? "ASX";
  const parsedAmount = parseFitAmount(first(params.amount));

  const form = (
    <form method="get" aria-label="Try a purchase" className="flex flex-wrap items-end gap-3">
      <label className="flex flex-col gap-1 text-sm">
        Code
        <input name="code" required maxLength={8} defaultValue={code} className={input} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Exchange
        <select name="exchange" defaultValue={exchange} className={input}>
          {EXCHANGES.map((e) => (
            <option key={e}>{e}</option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Amount to add
        <input name="amount" required inputMode="decimal" defaultValue={first(params.amount) ?? ""} className={input} />
      </label>
      <button type="submit" className="rounded border border-border px-3 py-1.5 text-sm">
        Check
      </button>
    </form>
  );
  if (!code || !parsedAmount) return <div className="mt-8">{form}</div>;
  if ("error" in parsedAmount) return <Result form={form}><Notice>{parsedAmount.error}</Notice></Result>;

  const db = getDb();
  const master = securityMasterRepository(db);
  const security = (await master.findActive(exchange, [code])).get(code);
  if (!security) return <Result form={form}><Notice>{code} on {exchange} is not in Orion yet. Add it to a watchlist or enter a trade first.</Notice></Result>;

  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const snapshot = await portfolioSnapshot(db, user.id, today);
  const healthy = snapshot.accounts.filter((a) => !a.problem);
  const bases = [...new Set(healthy.map((a) => a.account.baseCurrency))];
  if (bases.length > 1) return <Result form={form}><Notice>Your accounts use different base currencies, which this check does not combine yet.</Notice></Result>;
  const base = bases[0] ?? "AUD";
  const ids = [...new Set([...healthy.flatMap((a) => (a.valuation?.holdings ?? []).map((h) => h.securityId)), security.id])];
  const [securities, sectors, policy, expected] = await Promise.all([
    master.findByIdsWithExchange(ids),
    sectorsRepository(db, user.id).forSecurities(ids),
    investmentPolicyRepository(db, user.id).effective(),
    expectedReturnsNow(db, user.id, ids, today),
  ]);
  const { positions, unpriced } = fitPositions(healthy, securities, sectors, expected);
  const candidateExpected = expected.get(security.id);
  const fit = portfolioFit(
    positions,
    {
      securityId: security.id,
      label: security.ticker,
      amount: parsedAmount.amount,
      sector: sectors.get(security.id) ?? null,
      speculative: candidateExpected?.riskTier ? candidateExpected.riskTier === "speculative" : null,
      fund: security.type === "etf",
      country: countryOfExchange(exchange),
      currency: security.currency,
      expectedReturn: candidateExpected?.expectedReturn ?? null,
    },
    policy,
    policy.requiredReturnPercent,
  );

  return (
    <Result form={form}>
      <FitTables fit={fit} code={security.ticker} amount={`${grouped(parsedAmount.amount, 2)} ${base}`} suggestedPolicy={policy.versionNumber === 0} />
      {unpriced.length > 0 && <p className="text-sm text-muted">Left out because they have no recent price: {unpriced.join(", ")}.</p>}
    </Result>
  );
}

function Result({ form, children }: { form: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mt-8 flex flex-col gap-8">
      {form}
      {children}
    </div>
  );
}

const pct = (v: { toString(): string } & Parameters<typeof grouped>[0]) => `${grouped(v, 1)}%`;

function FitTables({ fit, code, amount, suggestedPolicy }: { fit: FitResult; code: string; amount: string; suggestedPolicy: boolean }) {
  const rows: [string, Exposure][] = [[`${code} weight`, fit.weight], ...(fit.sector ? ([[`Sector: ${fit.sector.key}`, fit.sector]] as [string, Exposure][]) : []), [`Market: ${marketName(fit.country.key)}`, fit.country], [`Currency: ${fit.currency.key}`, fit.currency]];
  return (
    <div className="flex flex-col gap-8">
      <div>
        <h2 className="mb-2 text-xl font-semibold">Adding {amount} of {code}</h2>
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Weights and exposures before and after</caption>
          <thead className="text-muted">
            <tr>
              <th className="py-1 pr-3 font-normal">Share of the portfolio</th>
              <th className="py-1 pr-3 text-right font-normal">Now</th>
              <th className="py-1 text-right font-normal">After</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, e]) => (
              <tr key={label} className="border-t border-border">
                <td className="py-1 pr-3">{label}</td>
                <td className="py-1 pr-3 text-right tabular-nums">{pct(e.before)}</td>
                <td className="py-1 text-right tabular-nums">{pct(e.after)}</td>
              </tr>
            ))}
            <tr className="border-t border-border">
              <td className="py-1 pr-3">Largest holding</td>
              <td className="py-1 pr-3 text-right tabular-nums">{fit.concentrationBefore ? pct(fit.concentrationBefore.largest.times(100)) : "–"}</td>
              <td className="py-1 text-right tabular-nums">{pct(fit.concentrationAfter.largest.times(100))}</td>
            </tr>
            <tr className="border-t border-border">
              <td className="py-1 pr-3">Effective number of holdings</td>
              <td className="py-1 pr-3 text-right tabular-nums">{fit.concentrationBefore ? grouped(fit.concentrationBefore.effectiveHoldings, 1) : "–"}</td>
              <td className="py-1 text-right tabular-nums">{grouped(fit.concentrationAfter.effectiveHoldings, 1)}</td>
            </tr>
          </tbody>
        </table>
        {!fit.sector ? (
          <p className="mt-2 text-sm text-muted">No sector is recorded for {code}; set one on the Allocation page to see the sector change.</p>
        ) : fit.sector.before.isZero() ? (
          <p className="mt-2 text-sm">Adds a sector you don&apos;t own yet ({fit.sector.key}), which your policy&apos;s aim of spreading across sectors favours.</p>
        ) : (
          <p className="mt-2 text-sm">Adds to {fit.sector.key}, a sector you already own ({pct(fit.sector.before)} of the portfolio now).</p>
        )}
      </div>
      <div>
        <h2 className="mb-2 text-xl font-semibold">Investment policy</h2>
        {suggestedPolicy && (
          <p className="mb-2 text-sm text-muted">
            Checked against Orion&apos;s suggested policy. <Link href="/portfolio/policy" className="underline">Review or change it</Link>.
          </p>
        )}
        {fit.policyAfter.length === 0 ? (
          <p className="text-sm text-muted">Your policy sets no position, sector or speculative limits.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {fit.policyAfter.map((r) => {
              const before = fit.policyBefore.find((b) => b.rule === r.rule);
              const newly = fit.newlyBroken.includes(r.rule);
              return (
                <li key={r.rule} className={newly ? "text-red-600 dark:text-red-400" : undefined}>
                  {RULE_LABELS[r.rule]} (limit {pct(r.limitPercent)}):{" "}
                  {r.status === "holds" ? "within the limit after this purchase" : r.status === "breaks" ? `${newly ? "this purchase would break it" : "already over the limit"} (${r.offenders.join(", ")})` : `unknown (${r.offenders.join(", ")} not classified)`}
                  {before && before.status === "breaks" && r.status === "holds" ? ", and back within it" : ""}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div>
        <h2 className="mb-2 text-xl font-semibold">Expected return</h2>
        <p className="text-sm text-muted">
          {fit.returns.status === "unknown_candidate"
            ? "No expected return is recorded for this security yet, so it cannot be compared with what you already own. Expected returns come from valuations with bear, base and bull probabilities."
            : `Expected ${pct(fit.returns.candidate.times(100))} a year.`}
        </p>
      </div>
    </div>
  );
}
