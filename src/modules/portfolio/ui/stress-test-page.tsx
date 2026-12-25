import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  currency,
  dateInTimeZone,
  exposures,
  GOLD_FACTOR,
  MOVES_TOGETHER,
  presetScenarios,
  stressDrivers,
  stressTest,
  toDecimal,
  type AllocationRow,
  type Decimal,
  type Scenario,
  type StressHolding,
  type StressResult,
} from "@/core/finance";
import { holdingCorrelations, loadStressContext, type AccountSnapshot, type HoldingCorrelations, type StressContext } from "@/core/portfolio";
import { customScenario, stressHoldings, type CustomScenarioInput } from "../services/stress-test";
import { ExposureTable, grouped, marketName, Notice, typeName } from "./exposure-table";
import { requireUserDb } from "@/core/auth/require-user-db";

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
        What your holdings would be worth if markets, the Australian dollar, gold or interest rates moved sharply, which holdings would cause most of the fall, and which
        holdings tend to rise and fall together. These are hypothetical &ldquo;what if&rdquo; moves applied to today&rsquo;s values, not forecasts.
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <StressTestContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function StressTestContent({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;
  const params = await searchParams;

  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const context = await loadStressContext(db, user.id, today);
  const snapshot = context.snapshot;
  if (snapshot.accounts.length === 0) return <Notice>No accounts yet. Add an account on the Portfolio page first.</Notice>;

  const ids = [...new Set(snapshot.accounts.flatMap((a) => (a.valuation?.holdings ?? []).filter((h) => h.marketValue !== null).map((h) => h.securityId)))];
  const correlations = await holdingCorrelations(db, ids, today);
  const custom: CustomScenarioInput = { au: first(params.au), us: first(params.us), other: first(params.other), base: first(params.base) };
  const selected = first(params.scenario);

  return (
    <div className="mt-8 flex flex-col gap-12">
      {snapshot.accounts.map((account) => (
        <AccountStress key={account.account.id} account={account} context={context} selected={selected} custom={custom} />
      ))}
      <MovesTogether correlations={correlations} tickerOf={(id) => context.securities.get(id)?.ticker ?? "Unknown"} />
    </div>
  );
}

function AccountStress({
  account,
  context,
  selected,
  custom,
}: {
  account: AccountSnapshot;
  context: StressContext;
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
  const securities = context.securities;
  const { holdings, unpriced } = stressHoldings(account, securities, context.sectors, context.factors);
  const foreign = [...new Set(holdings.map((h) => h.currency).filter((c) => c !== base))].sort();
  const presets = presetScenarios(foreign);
  const hasCustom = Object.values(custom).some((v) => v !== undefined && v.trim() !== "");
  const customResult = hasCustom ? customScenario(custom, base, foreign) : null;
  const customError = customResult && "error" in customResult ? customResult.error : null;
  const scenarios: Scenario[] = customResult && !("error" in customResult) ? [customResult, ...presets] : presets;
  const results = scenarios.map((s) => stressTest(base, holdings, s));
  const detail = results.find((r) => r.scenario.id === (customResult && !("error" in customResult) ? "custom" : selected)) ?? null;
  const tickerOf = (id: string) => securities.get(id)?.ticker ?? "Unknown";
  // A gold or rates move with nothing linked to it says nothing about the holdings: "0.00%" would read as "safe".
  const linked = new Set(holdings.flatMap((h) => h.factors ?? []));
  const unlinked = (r: StressResult) => {
    const factors = Object.keys(r.scenario.factors ?? {});
    return r.change.isZero() && factors.length > 0 && !factors.some((f) => linked.has(f));
  };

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
              <ExposureTable caption="By sector" rows={exposures(holdings, (h) => h.sector ?? (h.type === "etf" ? "Funds (many sectors)" : "No sector recorded"))} />
              <ExposureTable caption="By linked commodity or rate" rows={factorExposure(holdings, context.factorNames)} />
            </div>
            {!holdings.some((h) => h.factors?.includes(GOLD_FACTOR)) && (
              <p className="mt-2 text-sm text-muted">
                No holding is linked to gold, so Orion cannot say what &ldquo;Gold falls 25%&rdquo; would do. Link a company to the commodity &ldquo;Gold&rdquo; (&ldquo;is exposed to&rdquo;) under
                Relationships on its research page.
              </p>
            )}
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
                    <td className="py-2 pr-4 text-right tabular-nums">{unlinked(r) ? "—" : grouped(r.after, 2)}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{unlinked(r) ? "—" : signedAmount(r.change)}</td>
                    <td className="py-2 text-right tabular-nums">{unlinked(r) ? "Not known: no holding linked" : r.changeFraction ? signedPercent(r.changeFraction) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {detail && (
            <div>
              <h3 className="mb-1 font-medium">{detail.scenario.name}: by holding</h3>
              <p className="mb-2 text-sm text-muted">{detail.scenario.description}</p>
              {detail.scenario.assumption && <p className="mb-2 text-sm text-muted">Assumption: {detail.scenario.assumption}</p>}
              {stressDrivers(detail).length > 0 && (
                <p className="mb-2 text-sm">
                  Most of the {detail.change.isNegative() ? "fall" : "rise"} comes from{" "}
                  {stressDrivers(detail)
                    .map((d) => `${tickerOf(d.securityId)} (${d.shareOfChange.times(100).toFixed(0)}%)`)
                    .join(", ")}
                  .
                </p>
              )}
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
                    <th scope="col" className="py-2 pr-4 font-medium">
                      Set by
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
                      <td className="py-2 pr-4">{moveSourceText(h.moveSource, h.moveKey, context.factorNames)}</td>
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

/** Share of the value linked to each commodity or rate; a holding linked to two counts under both. */
function factorExposure(holdings: readonly StressHolding[], names: ReadonlyMap<string, string>): AllocationRow[] {
  const total = holdings.reduce((s, h) => s.plus(h.value), toDecimal(0));
  if (total.isZero()) return [];
  const sums = new Map<string, Decimal>();
  for (const h of holdings) {
    const keys = h.factors && h.factors.length > 0 ? h.factors.map((f) => names.get(f) ?? f) : ["Not linked"];
    for (const k of new Set(keys)) sums.set(k, (sums.get(k) ?? toDecimal(0)).plus(h.value));
  }
  return [...sums]
    .map(([key, value]) => ({ key, value, weight: value.div(total) }))
    .sort((a, b) => (a.key === "Not linked" ? 1 : b.key === "Not linked" ? -1 : b.value.comparedTo(a.value) || a.key.localeCompare(b.key)));
}

function moveSourceText(source: string, key: string | null, names: ReadonlyMap<string, string>): string {
  switch (source) {
    case "security":
      return "This holding";
    case "factor":
      return `Linked to ${key ? (names.get(key) ?? key) : "a factor"}`;
    case "sector":
      return key ?? "Sector";
    case "market":
      return key ? marketName(key) : "Market";
    case "other":
      return "Other markets";
    default:
      return "No move";
  }
}

/** Pairs of holdings whose daily prices rose and fell together over the last year. */
function MovesTogether({ correlations, tickerOf }: { correlations: HoldingCorrelations; tickerOf: (id: string) => string }) {
  const shown = correlations.pairs.slice(0, 10);
  return (
    <section aria-labelledby="moves-together">
      <h2 id="moves-together" className="text-xl font-semibold">
        Holdings that move together
      </h2>
      <p className="mt-1 text-sm text-muted">
        Correlation of daily price changes from stored closes between {correlations.from} and {correlations.to}: 1 means always up and down together, 0 means unrelated,
        -1 means opposite. Holdings at {MOVES_TOGETHER.toString()} or above count as one position against the policy&rsquo;s single-company limit, because in a fall they
        behave like one.
      </p>
      {shown.length === 0 ? (
        <Notice>Not enough stored prices yet: each pair needs about three months of shared trading days.</Notice>
      ) : (
        <>
          {correlations.average && (
            <p className="mt-2 text-sm">
              Average correlation across {correlations.pairs.length} {correlations.pairs.length === 1 ? "pair" : "pairs"}: {correlations.average.toFixed(2)}.
            </p>
          )}
          <table className="mt-2 w-full text-sm">
            <caption className="sr-only">Correlation between pairs of holdings</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted">
                <th scope="col" className="py-2 pr-4 font-medium">
                  Pair
                </th>
                <th scope="col" className="py-2 pr-4 text-right font-medium">
                  Correlation
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  Shared days
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <tr key={`${p.a}-${p.b}`} className="border-b border-border">
                  <th scope="row" className="py-2 pr-4 text-left font-normal">
                    {tickerOf(p.a)} and {tickerOf(p.b)}
                    {p.value.greaterThanOrEqualTo(MOVES_TOGETHER) ? " (move together)" : ""}
                  </th>
                  <td className="py-2 pr-4 text-right tabular-nums">{p.value.toFixed(2)}</td>
                  <td className="py-2 text-right tabular-nums">{p.shared}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {correlations.tooShort.length > 0 && <p className="mt-2 text-sm text-muted">Too few stored prices to compare: {correlations.tooShort.map(tickerOf).join(", ")}.</p>}
    </section>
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

function signedAmount(value: Decimal): string {
  const text = grouped(value, 2);
  return value.isZero() || text === "-0.00" ? "0.00" : value.isNegative() ? text : `+${text}`;
}

function signedPercent(fraction: Decimal): string {
  const text = fraction.times(100).toFixed(2);
  return text === "0.00" || text === "-0.00" ? "0.00%" : fraction.isNegative() ? `${text}%` : `+${text}%`;
}
