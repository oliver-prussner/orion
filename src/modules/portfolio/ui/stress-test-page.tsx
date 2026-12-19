import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { signedInUser } from "@/core/auth/server";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { databaseConfigured, getDb } from "@/core/db/server";
import { currency, dateInTimeZone, exposures, presetScenarios, stressTest, type Decimal, type Scenario, type StressHolding } from "@/core/finance";
import { portfolioSnapshot, type AccountSnapshot } from "@/core/portfolio";
import { customScenario, stressHoldings, type CustomScenarioInput } from "../services/stress-test";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Portfolio stress tests (roadmap D2, issue #114, D-029): hypothetical moves applied to current holdings. */
export function StressTestPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm">
        <Link href="/portfolio" className="underline">
          Portfolio
        </Link>
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Stress test</h1>
      <p className="mt-2 text-muted">
        What your holdings would be worth if markets or the Australian dollar moved sharply. These are hypothetical &ldquo;what if&rdquo; moves applied to today&rsquo;s values, not
        forecasts.
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <StressTestContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function StressTestContent({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  if (!databaseConfigured()) return <Notice>The database is not connected in this environment, so there is nothing to show yet.</Notice>;
  const user = await signedInUser();
  if (!user) return <Notice>Please sign in again.</Notice>;
  const params = await searchParams;

  const db = getDb();
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const snapshot = await portfolioSnapshot(db, user.id, today);
  if (snapshot.accounts.length === 0) return <Notice>No accounts yet. Add an account on the Portfolio page first.</Notice>;

  const ids = [...new Set(snapshot.accounts.flatMap((a) => (a.valuation?.holdings ?? []).map((h) => h.securityId)))];
  const securities = await securityMasterRepository(db).findByIdsWithExchange(ids);
  const custom: CustomScenarioInput = { au: first(params.au), us: first(params.us), other: first(params.other), base: first(params.base) };
  const selected = first(params.scenario);

  return (
    <div className="mt-8 flex flex-col gap-12">
      {snapshot.accounts.map((account) => (
        <AccountStress key={account.account.id} account={account} securities={securities} selected={selected} custom={custom} />
      ))}
    </div>
  );
}

function AccountStress({
  account,
  securities,
  selected,
  custom,
}: {
  account: AccountSnapshot;
  securities: Map<string, { ticker: string; name: string; currency: string; type: string; exchangeCode: string }>;
  selected: string | undefined;
  custom: CustomScenarioInput;
}) {
  const base = currency(account.account.baseCurrency);
  const headingId = `stress-${account.account.id}`;
  if (account.problem) {
    return (
      <article aria-labelledby={headingId}>
        <h2 id={headingId} className="text-xl font-semibold">
          {account.account.name}
        </h2>
        <Notice>The holdings cannot be worked out until the ledger problem on the Portfolio page is fixed.</Notice>
      </article>
    );
  }
  const { holdings, unpriced } = stressHoldings(account, securities);
  const foreign = [...new Set(holdings.map((h) => h.currency).filter((c) => c !== base))].sort();
  const presets = presetScenarios(foreign);
  const hasCustom = Object.values(custom).some((v) => v !== undefined && v.trim() !== "");
  const customResult = hasCustom ? customScenario(custom, base, foreign) : null;
  const customError = customResult && "error" in customResult ? customResult.error : null;
  const scenarios: Scenario[] = customResult && !("error" in customResult) ? [customResult, ...presets] : presets;
  const results = scenarios.map((s) => stressTest(base, holdings, s));
  const detail = results.find((r) => r.scenario.id === (customResult && !("error" in customResult) ? "custom" : selected)) ?? null;
  const tickerOf = (id: string) => securities.get(id)?.ticker ?? "Unknown";

  return (
    <article aria-labelledby={headingId} className="flex flex-col gap-8">
      <h2 id={headingId} className="text-xl font-semibold">
        {account.account.name} <span className="text-sm font-normal text-muted">{base}</span>
      </h2>

      {holdings.length === 0 ? (
        <Notice>No priced holdings in this account, so there is nothing to test yet.</Notice>
      ) : (
        <>
          {unpriced.length > 0 && (
            <p className="text-sm text-muted">Left out because they have no recent price: {unpriced.map(tickerOf).join(", ")}.</p>
          )}

          <div>
            <h3 className="mb-2 font-medium">Exposure</h3>
            <div className="grid gap-6 sm:grid-cols-3">
              <ExposureTable caption="By market" rows={exposures(holdings, (h) => marketName(h.country))} />
              <ExposureTable caption="By currency" rows={exposures(holdings, (h) => h.currency)} />
              <ExposureTable caption="By type" rows={exposures(holdings, (h) => typeName(h.type))} />
            </div>
          </div>

          <div>
            <h3 className="mb-2 font-medium">Scenarios</h3>
            <table className="w-full text-sm">
              <caption className="sr-only">Value of {account.account.name} under each scenario</caption>
              <thead>
                <tr className="border-b border-border text-left text-muted">
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Scenario
                  </th>
                  <th scope="col" className="py-2 pr-4 text-right font-medium">
                    Value after ({base})
                  </th>
                  <th scope="col" className="py-2 pr-4 text-right font-medium">
                    Change ({base})
                  </th>
                  <th scope="col" className="py-2 text-right font-medium">
                    Change
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-border">
                  <th scope="row" className="py-2 pr-4 text-left font-normal">
                    Today
                  </th>
                  <td className="py-2 pr-4 text-right tabular-nums">{grouped(results[0]!.before, 2)}</td>
                  <td className="py-2 pr-4 text-right">—</td>
                  <td className="py-2 text-right">—</td>
                </tr>
                {results.map((r) => (
                  <tr key={r.scenario.id} className="border-b border-border">
                    <th scope="row" className="py-2 pr-4 text-left font-normal">
                      <Link href={`?scenario=${r.scenario.id}#${headingId}`} className="underline" title={r.scenario.description}>
                        {r.scenario.name}
                      </Link>
                    </th>
                    <td className="py-2 pr-4 text-right tabular-nums">{grouped(r.after, 2)}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{signedAmount(r.change)}</td>
                    <td className="py-2 text-right tabular-nums">{r.changeFraction ? signedPercent(r.changeFraction) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {detail && (
            <div>
              <h3 className="mb-1 font-medium">{detail.scenario.name}: by holding</h3>
              <p className="mb-2 text-sm text-muted">{detail.scenario.description}</p>
              <table className="w-full text-sm">
                <caption className="sr-only">Each holding under {detail.scenario.name}</caption>
                <thead>
                  <tr className="border-b border-border text-left text-muted">
                    <th scope="col" className="py-2 pr-4 font-medium">
                      Holding
                    </th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">
                      Price move
                    </th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">
                      Currency move
                    </th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">
                      Value now ({base})
                    </th>
                    <th scope="col" className="py-2 text-right font-medium">
                      Value after ({base})
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {detail.holdings.map((h) => (
                    <tr key={h.securityId} className="border-b border-border">
                      <th scope="row" className="py-2 pr-4 text-left font-normal">
                        {tickerOf(h.securityId)}
                      </th>
                      <td className="py-2 pr-4 text-right tabular-nums">{signedPercent(h.priceMove)}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{signedPercent(h.currencyMove)}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{grouped(h.before, 2)}</td>
                      <td className="py-2 text-right tabular-nums">{grouped(h.after, 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <form method="get" className="flex flex-col gap-3 rounded-lg border border-border p-4" aria-labelledby={`${headingId}-custom`}>
            <h3 id={`${headingId}-custom`} className="font-medium">
              Try your own moves
            </h3>
            <p className="text-sm text-muted">Percentages, e.g. -20 for a 20% fall. Leave a box empty for no move.</p>
            {customError && (
              <p role="alert" className="text-sm text-red-600">
                {customError}
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-4">
              <PercentField name="au" label="Australian shares (%)" value={custom.au} />
              <PercentField name="us" label="US shares (%)" value={custom.us} />
              <PercentField name="other" label="Other markets (%)" value={custom.other} />
              <PercentField name="base" label={`${base} against other currencies (%)`} value={custom.base} />
            </div>
            <div>
              <button type="submit" className="rounded border border-border px-3 py-1.5 text-sm">
                Run scenario
              </button>
            </div>
          </form>
        </>
      )}
    </article>
  );
}

function PercentField({ name, label, value }: { name: string; label: string; value: string | undefined }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      {label}
      <input name={name} defaultValue={value ?? ""} inputMode="decimal" className="rounded border border-border bg-transparent px-2 py-1.5" />
    </label>
  );
}

function ExposureTable({ caption, rows }: { caption: string; rows: { key: string; value: Decimal; weight: Decimal }[] }) {
  return (
    <table className="w-full text-sm">
      <caption className="mb-1 text-left text-muted">{caption}</caption>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="border-b border-border">
            <th scope="row" className="py-1 pr-4 text-left font-normal">
              {r.key}
            </th>
            <td className="py-1 text-right tabular-nums">{grouped(r.weight.times(100), 1)}%</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const MARKETS: Record<string, string> = { AU: "Australia", US: "United States" };
const marketName = (country: StressHolding["country"]) => MARKETS[country] ?? country;
const TYPES: Record<string, string> = { stock: "Shares", etf: "ETFs" };
const typeName = (type: string) => TYPES[type] ?? type;

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="mt-2 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted">{children}</p>;
}

/** Fixed decimal places with thousands separators, from the exact decimal (no float conversion). */
function grouped(value: Decimal, places: number): string {
  const [whole, fraction] = value.toFixed(places).split(".");
  const sign = whole!.startsWith("-") ? "-" : "";
  const digits = whole!.replace("-", "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${digits}${fraction ? `.${fraction}` : ""}`;
}

function signedAmount(value: Decimal): string {
  const text = grouped(value, 2);
  return value.isZero() || text === "-0.00" ? "0.00" : value.isNegative() ? text : `+${text}`;
}

function signedPercent(fraction: Decimal): string {
  const text = fraction.times(100).toFixed(2);
  return text === "0.00" || text === "-0.00" ? "0.00%" : fraction.isNegative() ? `${text}%` : `+${text}%`;
}
