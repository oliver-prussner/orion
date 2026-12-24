import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { cashFlowReportsRepository } from "@/core/db/repositories/cash-flows";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { peerSetsRepository, type PeerSetView } from "@/core/db/repositories/peer-sets";
import { pricesRepository } from "@/core/db/repositories/prices";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { valuationDraftsRepository, type ValuationDraft } from "@/core/db/repositories/valuation-drafts";
import { valuationsRepository, type DcfValuationVersion, type ValuationVersion } from "@/core/db/repositories/valuations";
import { getDb } from "@/core/db/server";
import { BUY_BELOW_HORIZON_YEARS, BUY_BELOW_MARGIN, buyBelowPrice, medianOfPasses, mergeStatements, RATIO_DEFINITIONS, SCENARIO_NAMES, toDecimal, type Decimal } from "@/core/finance";
import { adjustedReturn, returnAdjustment, type ReturnAdjustment } from "@/core/predictions";
import { loadTrackRecord } from "@/core/predictions/load-track-record";
import { runValuation, type ReverseOutput } from "@/core/valuation/inputs";
import { companyHistory, marketImpliedExpectations, priceNow, type MarketImplied } from "@/core/valuation/market-implied";
import { valuationModule } from "../index";
import { RISK_TIER_OPTIONS } from "../services/form-fields";
import { explorerInputsToForm } from "../services/explorer-form";
import { explorerPrefillFromCashFlows } from "../services/explorer-prefill";
import { inputsToForm, SCENARIO_LABELS, type FormValues } from "../services/form-inputs";
import { peerLinesText } from "../services/peer-lines";
import { prefillFromStatements } from "../services/prefill";
import { discardValuationDraftAction, savePeersAction } from "./actions";
import { ComparablesSection } from "./comparables-section";
import { ExplorerDetail } from "./explorer-detail";
import { ExplorerForm } from "./explorer-form";
import { ValuationForm } from "./valuation-form";
import { requireUserDb } from "@/core/auth/require-user-db";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export function ValuationPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="mx-auto max-w-6xl px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">{valuationModule.label}</h1>
      <p className="mt-2 text-muted">{valuationModule.summary}</p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <ValuationContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function perShare(value: string | { toString(): string }, currency: string): string {
  const d = toDecimal(String(value));
  return `${currency} ${d.toFixed(d.abs().lessThan(1) ? 3 : 2)}`;
}
const percent = (value: string | null | undefined, dp = 1) => (value == null ? "n/a" : `${toDecimal(value).times(100).toFixed(dp)}%`);
const amount = (value: string) => toDecimal(value).toFixed(1);
const sydneyToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(new Date());

async function ValuationContent({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;
  const params = await searchParams;
  const repo = valuationsRepository(db, user.id);
  const securitiesRepo = securityMasterRepository(db);

  const versionId = first(params.version);
  if (versionId && UUID.test(versionId)) {
    const version = await repo.getVersion(versionId);
    if (!version) return <Notice>That valuation version was not found.</Notice>;
    return <SecurityView securityId={version.securityId} shownVersion={version} userId={user.id} />;
  }

  let securityId = first(params.security);
  const code = first(params.code)?.trim().toUpperCase();
  if (!securityId && code) {
    const exchange = first(params.exchange) ?? "ASX";
    const found = (await securitiesRepo.findActive(exchange, [code])).get(code);
    if (!found) {
      return (
        <div className="mt-8 flex flex-col gap-6">
          <Notice>
            {code} on {exchange} is not in Orion yet. Add it from a watchlist or the portfolio first, then value it here.
          </Notice>
          <StartForm />
        </div>
      );
    }
    securityId = found.id;
  }
  const draftId = first(params.draft);
  if (securityId && UUID.test(securityId))
    return (
      <SecurityView
        securityId={securityId}
        shownVersion={null}
        userId={user.id}
        peersError={first(params.peersError)}
        comparablesError={first(params.comparablesError)}
        draftId={draftId && UUID.test(draftId) ? draftId : undefined}
        method={first(params.method) === "risked_nav" ? "risked_nav" : first(params.method) === "dcf" ? "dcf" : undefined}
      />
    );

  const latest = await repo.listLatest();
  const prices = await pricesRepository(db).latestCloses(latest.map((v) => v.securityId));
  const waiting = await valuationDraftsRepository(db, user.id).pending();
  const waitingSecurities = await securitiesRepo.findByIdsWithExchange([...new Set(waiting.map((d) => d.securityId))]);
  return (
    <div className="mt-8 flex flex-col gap-10">
      {waiting.length > 0 && (
        <section aria-labelledby="waiting-heading" className="rounded-lg border border-border p-4">
          <h2 id="waiting-heading" className="mb-2 font-medium">
            Waiting for you: {waiting.length} proposed {waiting.length === 1 ? "valuation" : "valuations"}
          </h2>
          <ul className="flex flex-col gap-1 text-sm">
            {waiting.map((d) => {
              const sec = waitingSecurities.get(d.securityId);
              return (
                <li key={d.id}>
                  <Link href={`/valuation?security=${d.securityId}&draft=${d.id}#new-heading`} className="underline">
                    {sec ? `${sec.exchangeCode}:${sec.ticker}` : "Security"}
                  </Link>{" "}
                  <span className="text-muted">
                    {d.source}, {d.createdAt.toISOString().slice(0, 10)}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section aria-labelledby="valued-heading">
        <h2 id="valued-heading" className="mb-3 text-lg font-semibold">
          Your valuations
        </h2>
        {latest.length === 0 ? (
          <p className="text-sm text-muted">No valuations yet. Start one below.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Latest valuation of each security</caption>
              <thead className="text-muted">
                <tr>
                  <th className="py-1 pr-3 font-normal">Security</th>
                  <th className="py-1 pr-3 font-normal">Version</th>
                  <th className="py-1 pr-3 font-normal">Bear to bull</th>
                  <th className="py-1 pr-3 font-normal">Base value</th>
                  <th className="py-1 pr-3 font-normal">Last close</th>
                  <th className="py-1 pr-3 font-normal">Margin of safety</th>
                </tr>
              </thead>
              <tbody>
                {latest.map((v) => {
                  const close = prices.get(v.securityId);
                  const sameCurrency = close && close.currency === v.currency;
                  const mos = sameCurrency && v.baseValuePerShare.greaterThan(0) ? v.baseValuePerShare.minus(close.close).dividedBy(v.baseValuePerShare).toString() : null;
                  return (
                    <tr key={v.id} className="border-t border-border">
                      <td className="py-2 pr-3">
                        <Link href={`/valuation?version=${v.id}`} className="underline">
                          {v.exchangeCode}:{v.ticker}
                        </Link>{" "}
                        <span className="text-muted">{v.securityName}</span>
                      </td>
                      <td className="py-2 pr-3">
                        v{v.versionNumber}, {v.asOf}
                      </td>
                      <td className="py-2 pr-3">
                        {perShare(v.lowValuePerShare, v.currency)} to {perShare(v.highValuePerShare, v.currency)}
                      </td>
                      <td className="py-2 pr-3">{perShare(v.baseValuePerShare, v.currency)}</td>
                      <td className="py-2 pr-3">{close ? `${perShare(close.close, close.currency)} (${close.date})` : "Pending"}</td>
                      <td className="py-2 pr-3">{mos ? percent(mos) : "n/a"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section aria-labelledby="start-heading">
        <h2 id="start-heading" className="mb-3 text-lg font-semibold">
          Start a valuation
        </h2>
        <StartForm />
      </section>
    </div>
  );
}

function StartForm() {
  return (
    <form action="/valuation" className="flex flex-wrap items-end gap-3">
      <label className="flex flex-col gap-1 text-sm">
        Exchange
        <select name="exchange" defaultValue="ASX" className="rounded border border-border bg-transparent px-2 py-1.5">
          <option value="ASX">ASX</option>
          <option value="NASDAQ">NASDAQ</option>
          <option value="NYSE">NYSE</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Code
        <input name="code" required maxLength={6} autoComplete="off" placeholder="e.g. BHP" className="w-28 rounded border border-border bg-transparent px-2 py-1.5 uppercase" />
      </label>
      <button type="submit" className="rounded border border-border px-3 py-1.5 text-sm">
        Open valuation
      </button>
    </form>
  );
}

async function SecurityView({
  securityId,
  shownVersion,
  userId,
  peersError,
  comparablesError,
  draftId,
  method: chosenMethod,
}: {
  securityId: string;
  shownVersion: ValuationVersion | null;
  userId: string;
  peersError?: string;
  comparablesError?: string;
  draftId?: string;
  /** The new-version form's method; defaults to the latest version's. */
  method?: ValuationVersion["method"];
}) {
  const db = getDb();
  const security = (await securityMasterRepository(db).findByIdsWithExchange([securityId])).get(securityId);
  if (!security) return <Notice>That security was not found.</Notice>;
  const versions = await valuationsRepository(db, userId).listVersions(securityId);
  const shown = shownVersion ?? versions[0] ?? null;
  const close = (await pricesRepository(db).latestCloses([securityId])).get(securityId);
  const requiredReturnPercent = (await investmentPolicyRepository(db, userId).current())?.requiredReturnPercent ?? null;
  // Orion's own forecast record for this method and sector (learning from past forecasts).
  const [trackRecord, sectorOf] = await Promise.all([loadTrackRecord(db, userId), sectorsRepository(db, userId).forSecurities([securityId])]);
  const adjustment = shown ? returnAdjustment(trackRecord, shown.method, sectorOf.get(securityId) ?? null) : null;
  const peerSet = await peerSetsRepository(db, userId).getForSecurity(securityId);
  const drafts = await valuationDraftsRepository(db, userId).pending(securityId);
  const openDraft = draftId ? drafts.find((d) => d.id === draftId) : undefined;

  let defaults: FormValues;
  let dataSnapshot: Record<string, unknown>;
  let history: { fiscalPeriod: string; metric: string; value: string | null }[] = [];
  const statements = await financialStatementsRepository(db).listForSecurity(securityId, { periodLength: "annual" });
  const prefill = prefillFromStatements(statements);
  // What today's price assumes, against the base case and the company's own record.
  const now = shown?.method === "dcf" ? priceNow({ currency: shown.currency, asOf: shown.asOf, price: shown.outputs.price }, close ? { date: close.date, close: close.close, currency: close.currency } : null) : null;
  const marketImplied = shown?.method === "dcf" && now ? marketImpliedExpectations(shown.inputs, now.price, now.date, companyHistory(mergeStatements(statements))) : null;
  // A connector draft is always a discounted cash flow valuation.
  const method = openDraft ? "dcf" : (chosenMethod ?? versions[0]?.method ?? "dcf");
  // A new version starts from the latest version of the same method.
  const startFrom = versions.find((v) => v.method === method);
  // The latest quarterly cash flow report starts an explorer's balance sheet and funding (issue #198).
  const latestReport = method === "risked_nav" ? ((await cashFlowReportsRepository(db, userId).list(securityId))[0] ?? null) : null;
  const cashPrefill = latestReport ? explorerPrefillFromCashFlows(latestReport, close ?? null) : null;
  if (startFrom) {
    defaults = startFrom.method === "risked_nav" ? explorerInputsToForm(startFrom.inputs) : inputsToForm(startFrom.inputs);
    dataSnapshot = { startedFrom: `version ${startFrom.versionNumber}`, ...(startFrom.method === "dcf" ? (prefill?.snapshot ?? {}) : {}) };
    // A newer quarter than the version replaces cash, shares and their source; funding stays ollie's.
    if (startFrom.method === "risked_nav" && latestReport && cashPrefill && latestReport.quarterEnded > startFrom.asOf && defaults.unit === "1000000") {
      const { cash, sharesOnIssue, balanceSource } = cashPrefill.values;
      defaults = { ...defaults, cash: cash!, balanceSource: balanceSource!, ...(sharesOnIssue ? { sharesOnIssue } : {}) };
      dataSnapshot = { ...dataSnapshot, ...cashPrefill.snapshot };
    }
  } else if (method === "risked_nav") {
    defaults = { currency: security.currency, unit: "1000000", requiredMarginOfSafety: "25", ...(cashPrefill?.values ?? {}) };
    dataSnapshot = cashPrefill
      ? { note: "Explorer valuation; cash, shares and funding from the latest quarterly cash flow report, projects and chances entered by ollie.", ...cashPrefill.snapshot }
      : { note: "Explorer valuation; projects, balance sheet and chances entered by ollie." };
  } else {
    defaults = prefill?.values ?? { currency: security.currency, unit: "1000000", years: "5" };
    dataSnapshot = prefill?.snapshot ?? { note: "No stored statements; all figures entered by ollie." };
  }
  history = prefill?.history ?? [];
  if (openDraft) {
    defaults = { ...inputsToForm(openDraft.inputs), notes: openDraft.notes ?? "", changeSummary: `From ${openDraft.source}'s draft of ${openDraft.createdAt.toISOString().slice(0, 10)}` };
    dataSnapshot = { startedFrom: `draft ${openDraft.id}`, proposedBy: openDraft.source, ...(prefill?.snapshot ?? {}) };
  }
  if (close) {
    defaults = { ...defaults, price: close.close.toString(), priceDate: close.date };
    dataSnapshot = { ...dataSnapshot, price: { close: close.close.toString(), date: close.date, currency: close.currency, provider: close.provider } };
  }

  return (
    <div className="mt-8 flex flex-col gap-10">
      <p className="text-sm">
        <Link href="/valuation" className="underline">
          All valuations
        </Link>
      </p>
      <h2 className="text-xl font-semibold">
        {security.ticker} <span className="font-normal text-muted">{security.name}</span>
      </h2>
      {drafts.length > 0 && <DraftsSection securityId={securityId} drafts={drafts} openDraftId={openDraft?.id} />}

      {shown ? (
        shown.method === "risked_nav" ? (
          <ExplorerDetail version={shown} riskAndReward={<RiskAndReward version={shown} requiredReturnPercent={requiredReturnPercent} adjustment={adjustment} />} />
        ) : (
          <VersionDetail version={shown} requiredReturnPercent={requiredReturnPercent} adjustment={adjustment} marketImplied={marketImplied} />
        )
      ) : (
        <p className="text-sm text-muted">Not valued yet.</p>
      )}

      {versions.length > 0 && (
        <section aria-labelledby="history-heading">
          <h3 id="history-heading" className="mb-2 font-medium">
            Versions
          </h3>
          <ul className="flex flex-col gap-1 text-sm">
            {versions.map((v) => (
              <li key={v.id}>
                <Link href={`/valuation?version=${v.id}`} aria-current={v.id === shown?.id ? "page" : undefined} className="underline">
                  v{v.versionNumber}
                </Link>{" "}
                {v.asOf}: base {perShare(v.baseValuePerShare, v.currency)}
                {v.changeSummary && <span className="text-muted"> ({v.changeSummary})</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <PeersSection securityId={securityId} exchangeCode={security.exchangeCode} peerSet={peerSet} error={peersError} />

      <ComparablesSection db={db} userId={userId} securityId={securityId} asOf={sydneyToday()} error={comparablesError} />

      {history.length > 0 && <HistoryTable history={history} />}

      <section aria-labelledby="new-heading">
        <h3 id="new-heading" className="mb-3 text-lg font-semibold">
          {versions.length === 0 ? "First valuation" : "New version"}
        </h3>
        <nav aria-label="Valuation method" className="mb-4 flex flex-wrap gap-4 text-sm">
          <Link href={`/valuation?security=${securityId}&method=dcf#new-heading`} aria-current={method === "dcf" ? "page" : undefined} className="underline">
            Discounted cash flow
          </Link>
          <Link href={`/valuation?security=${securityId}&method=risked_nav#new-heading`} aria-current={method === "risked_nav" ? "page" : undefined} className="underline">
            Explorer: projects not yet producing
          </Link>
        </nav>
        {method === "risked_nav" && (
          <p className="mb-4 text-sm text-muted">
            For a company whose cash flows cannot be forecast yet. Each project is valued as if developed and weighted by the chance it is; the bear case assumes every
            project fails and the bull case that every project is built. Cash still to raise is assumed issued at the raise price, which dilutes existing shares.
          </p>
        )}
        {method === "dcf" && !startFrom && (
          <p className="mb-4 text-sm text-muted">
            {prefill
              ? `Base-year figures and last year's ratios come from the stored ${prefill.snapshot.baseYear as string} statements. Revenue growth and discount rates are yours to set.`
              : "No financial statements are stored for this security, so enter the base-year figures from its annual report."}
          </p>
        )}
        {openDraft && <p className="mb-4 text-sm">Filled from the draft below. Check every assumption and its sources before you save; saving makes it your version.</p>}
        {method === "risked_nav" ? (
          <ExplorerForm securityId={securityId} defaults={defaults} dataSnapshot={JSON.stringify(dataSnapshot)} asOf={sydneyToday()} isFirstVersion={versions.length === 0} />
        ) : (
          <ValuationForm
            key={openDraft?.id ?? "fresh"}
            securityId={securityId}
            defaults={defaults}
            dataSnapshot={JSON.stringify(dataSnapshot)}
            asOf={sydneyToday()}
            isFirstVersion={versions.length === 0}
            draftId={openDraft?.id}
          />
        )}
      </section>
    </div>
  );
}

/** Connector drafts waiting for ollie (issue #249): open one in the form, or discard it. */
function DraftsSection({ securityId, drafts, openDraftId }: { securityId: string; drafts: ValuationDraft[]; openDraftId?: string }) {
  return (
    <section aria-labelledby="drafts-heading" className="rounded-lg border border-border p-4">
      <h3 id="drafts-heading" className="mb-1 font-medium">
        Waiting for you: proposed valuations
      </h3>
      <p className="mb-3 text-sm text-muted">Proposed through the Orion connector. A draft is not a valuation until you save it as a version.</p>
      <ul className="flex flex-col gap-3 text-sm">
        {drafts.map((d) => {
          const outputs = runValuation(d.inputs);
          return (
            <li key={d.id} className="flex flex-col gap-1">
              <span>
                {d.source}, {d.createdAt.toISOString().slice(0, 10)}: bear {perShare(outputs.scenarios.bear.valuePerShare, outputs.currency)}, base{" "}
                {perShare(outputs.scenarios.base.valuePerShare, outputs.currency)}, bull {perShare(outputs.scenarios.bull.valuePerShare, outputs.currency)}
              </span>
              {d.notes && <span className="whitespace-pre-line text-muted">{d.notes}</span>}
              <span className="flex flex-wrap gap-3">
                {d.id === openDraftId ? (
                  <span className="text-muted">Open in the form below</span>
                ) : (
                  <Link href={`/valuation?security=${securityId}&draft=${d.id}#new-heading`} className="underline">
                    Open in the form
                  </Link>
                )}
                <form action={discardValuationDraftAction}>
                  <input type="hidden" name="draftId" value={d.id} />
                  <input type="hidden" name="securityId" value={securityId} />
                  <button type="submit" className="underline">
                    Discard
                  </button>
                </form>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PeersSection({ securityId, exchangeCode, peerSet, error }: { securityId: string; exchangeCode: string; peerSet: PeerSetView | null; error?: string }) {
  const peers = peerSet?.peers ?? [];
  const text = peerLinesText(
    peers.map((p) => ({ exchange: p.exchangeCode, code: p.security.ticker, reason: p.member.reason })),
    exchangeCode,
  );
  return (
    <section id="peers" aria-labelledby="peers-heading">
      <h3 id="peers-heading" className="mb-2 font-medium">
        Peers
      </h3>
      {peers.length > 0 ? (
        <ul className="mb-3 flex flex-col gap-1 text-sm">
          {peers.map((p) => (
            <li key={p.member.id}>
              <span className="font-medium">
                {p.exchangeCode}:{p.security.ticker}
              </span>{" "}
              {p.security.name}: <span className="text-muted">{p.member.reason}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-3 text-sm text-muted">No peers chosen yet. Comparable-company valuation uses these companies.</p>
      )}
      {peerSet?.set.notes && <p className="mb-3 text-sm">{peerSet.set.notes}</p>}
      {error && (
        <p role="alert" className="mb-3 text-sm text-red-600">
          {error}
        </p>
      )}
      <details open={peers.length === 0 || Boolean(error)}>
        <summary className="cursor-pointer text-sm underline">Edit peers</summary>
        <form action={savePeersAction} className="mt-3 flex max-w-2xl flex-col gap-3">
          <input type="hidden" name="securityId" value={securityId} />
          <label className="flex flex-col gap-1 text-sm">
            Peers, one per line: code, then why it is a fair comparison
            <span className="text-xs text-muted">e.g. &quot;RIO Same commodity, similar size&quot; or &quot;NYSE:KO Global drinks peer&quot;. Up to 20.</span>
            <textarea name="peers" rows={5} defaultValue={text} className="rounded border border-border bg-transparent px-2 py-1.5 font-mono text-sm" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            How the peers were chosen (optional)
            <textarea name="notes" rows={2} maxLength={1000} defaultValue={peerSet?.set.notes ?? ""} className="rounded border border-border bg-transparent px-2 py-1.5" />
          </label>
          <button type="submit" className="self-start rounded border border-border px-3 py-1.5 text-sm">
            Save peers
          </button>
        </form>
      </details>
    </section>
  );
}

function HistoryTable({ history }: { history: { fiscalPeriod: string; metric: string; value: string | null }[] }) {
  const periods = [...new Set(history.map((h) => h.fiscalPeriod))];
  const metrics = [...new Set(history.map((h) => h.metric))];
  const label = (m: string) => RATIO_DEFINITIONS.find((d) => d.code === m)?.label ?? m;
  return (
    <section aria-labelledby="ratios-heading">
      <h3 id="ratios-heading" className="mb-2 font-medium">
        Reported history
      </h3>
      <div className="overflow-x-auto">
        <table className="text-left text-sm">
          <thead className="text-muted">
            <tr>
              <th className="py-1 pr-4 font-normal">Metric</th>
              {periods.map((p) => (
                <th key={p} className="py-1 pr-4 font-normal">
                  {p}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {metrics.map((m) => (
              <tr key={m} className="border-t border-border">
                <th scope="row" className="py-1 pr-4 font-normal" title={RATIO_DEFINITIONS.find((d) => d.code === m)?.definition}>
                  {label(m)}
                </th>
                {periods.map((p) => {
                  const v = history.find((h) => h.metric === m && h.fiscalPeriod === p)?.value;
                  return (
                    <td key={p} className="py-1 pr-4">
                      {v == null ? "n/a" : `${v}%`}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** The probabilities as the median of three independent passes, and how far apart the passes were (issue #242). */
function PassesNote({ passes }: { passes: NonNullable<DcfValuationVersion["inputs"]["weightPasses"]> }) {
  const { weights, spread, maxSpread } = medianOfPasses(passes);
  const pc = (d: Decimal) => `${d.times(100).toDecimalPlaces(1).toString()}%`;
  return (
    <p className="text-sm" aria-label="Probability passes">
      Probabilities are the median of three independent passes: bear {pc(weights.bear)}, base {pc(weights.base)}, bull {pc(weights.bull)}.{" "}
      <span className="text-muted">
        The passes differed by up to {pc(spread.bear)} on bear, {pc(spread.base)} on base and {pc(spread.bull)} on bull
        {maxSpread.greaterThan("0.15") ? ", which is wide: the odds are unsure." : "."}
      </span>
    </p>
  );
}

function VersionDetail({
  version: v,
  requiredReturnPercent,
  adjustment,
  marketImplied,
}: {
  version: DcfValuationVersion;
  requiredReturnPercent: Decimal | null;
  adjustment: ReturnAdjustment | null;
  marketImplied: MarketImplied | null;
}) {
  const o = v.outputs;
  const c = v.currency;
  const unitName = v.inputs.unit === "1000000" ? "millions" : v.inputs.unit === "1000" ? "thousands" : "units";
  const base = o.scenarios.base;
  return (
    <article aria-labelledby="version-heading" className="flex flex-col gap-6">
      <header>
        <h3 id="version-heading" className="text-lg font-semibold">
          Version {v.versionNumber}, as of {v.asOf}
        </h3>
        {v.changeSummary && <p className="text-sm text-muted">Changed: {v.changeSummary}</p>}
      </header>

      <dl className="grid gap-3 sm:grid-cols-4">
        {SCENARIO_NAMES.map((s) => (
          <div key={s} className="rounded-lg border border-border p-3">
            <dt className="text-sm text-muted">{SCENARIO_LABELS[s]} value per share</dt>
            <dd className="text-lg font-semibold">{perShare(o.scenarios[s].valuePerShare, c)}</dd>
          </div>
        ))}
        <div className="rounded-lg border border-border p-3">
          <dt className="text-sm text-muted">Probability-weighted</dt>
          <dd className="text-lg font-semibold">{o.weightedValuePerShare ? perShare(o.weightedValuePerShare, c) : "No weights given"}</dd>
        </div>
      </dl>
      {v.inputs.weightPasses && <PassesNote passes={v.inputs.weightPasses} />}
      {!o.ordered && <p className="text-sm text-red-600">The bear case is worth more than the base case or the base more than the bull. Check the scenario labels.</p>}
      {toDecimal(base.terminalShareOfEnterpriseValue).greaterThan("0.75") && (
        <p className="text-sm">
          {percent(base.terminalShareOfEnterpriseValue, 0)} of the base-case value comes from the terminal value, so the result depends heavily on the long-run
          assumptions.
        </p>
      )}

      {o.price && (
        <section aria-labelledby="price-heading">
          <h4 id="price-heading" className="mb-2 font-medium">
            Against the price
          </h4>
          <ul className="flex flex-col gap-1 text-sm">
            <li>
              Price {perShare(o.price.price, c)}
              {o.price.priceDate && ` on ${o.price.priceDate}`}
            </li>
            <li>
              Margin of safety (base case): {percent(o.price.marginOfSafety)}; upside {percent(o.price.upside)} (bear {percent(o.price.bearUpside)}, bull{" "}
              {percent(o.price.bullUpside)})
            </li>
            <li>
              Entry price for a {percent(v.inputs.requiredMarginOfSafety, 0)} margin of safety: {perShare(o.price.entryPrice, c)} (price is{" "}
              {o.price.position === "at_or_below_entry_price" ? "at or below it" : o.price.position === "above_value" ? "above the base value" : "between it and the base value"})
            </li>
            <li>Yearly return the price implies if the base case comes true: {o.price.impliedReturn ? percent(o.price.impliedReturn) : "no rate fits"}</li>
            {o.price.downsideToUpside && (
              <li>
                Downside to the bear value {percent(o.price.downsideToUpside.downside)} against upside to the bull value {percent(o.price.downsideToUpside.upside)}
                {o.price.downsideToUpside.ratio ? ` (downside-to-upside ${toDecimal(o.price.downsideToUpside.ratio).toFixed(2)})` : " (no upside even in the bull case)"}
              </li>
            )}
          </ul>
          <RiskAndReward version={v} requiredReturnPercent={requiredReturnPercent} adjustment={adjustment} />
          {o.price.reverse && (
            <div className="mt-3">
              <h5 className="text-sm font-medium">What the price already assumes (reverse DCF)</h5>
              <p className="text-xs text-muted">Each line changes one base-case assumption, the same in every forecast year, until the value equals the price.</p>
              <ul className="mt-1 flex flex-col gap-1 text-sm">
                <ReverseLine label="Revenue growth" output={o.price.reverse.revenueGrowth} />
                <ReverseLine label="EBIT margin" output={o.price.reverse.ebitMargin} />
              </ul>
            </div>
          )}
          {marketImplied && (
            <div className="mt-3" role="note" aria-label="What today's price assumes">
              <h5 className="text-sm font-medium">What today&apos;s price assumes, against the company&apos;s record</h5>
              <ul className="mt-1 flex list-disc flex-col gap-1 pl-5 text-sm">
                {marketImplied.sentences.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <p className="mt-1 text-xs text-muted">
                Worked out again at the latest stored price with every other base-case input unchanged; history is from stored annual statements. This feeds the opportunity
                score&apos;s expectation gap.
              </p>
            </div>
          )}
        </section>
      )}

      <section aria-labelledby="bridge-heading">
        <h4 id="bridge-heading" className="mb-2 font-medium">
          Base case ({c} {unitName})
        </h4>
        <div className="overflow-x-auto">
          <table className="text-left text-sm">
            <caption className="sr-only">Base case forecast and discounting</caption>
            <thead className="text-muted">
              <tr>
                <th className="py-1 pr-4 font-normal">Year</th>
                <th className="py-1 pr-4 font-normal">Revenue</th>
                <th className="py-1 pr-4 font-normal">EBIT</th>
                <th className="py-1 pr-4 font-normal">Free cash flow</th>
                <th className="py-1 pr-4 font-normal">Present value</th>
              </tr>
            </thead>
            <tbody>
              {base.years.map((y) => (
                <tr key={y.label} className="border-t border-border">
                  <th scope="row" className="py-1 pr-4 font-normal">
                    {y.label}
                  </th>
                  <td className="py-1 pr-4">{amount(y.revenue)}</td>
                  <td className="py-1 pr-4">{amount(y.ebit)}</td>
                  <td className="py-1 pr-4">{amount(y.freeCashFlow)}</td>
                  <td className="py-1 pr-4">{amount(y.presentValue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="mt-2 flex flex-col gap-1 text-sm">
          <li>
            Terminal value {amount(base.terminalValue)}, worth {amount(base.presentValueOfTerminalValue)} today ({percent(base.terminalShareOfEnterpriseValue, 0)} of
            enterprise value); implies {base.impliedTerminalMultiple ? `${toDecimal(base.impliedTerminalMultiple).toFixed(1)}x EBITDA` : "n/a"} and{" "}
            {percent(base.impliedTerminalGrowth)} growth forever
          </li>
          <li>
            Enterprise value {amount(base.enterpriseValue)} less net debt {amount(base.netDebt)} and other claims, plus non-operating assets = equity{" "}
            {amount(base.equityValue)}
          </li>
          <li>Discount rate {percent(v.inputs.scenarios.base.discountRate)}</li>
          {o.wacc && (
            <li>
              WACC build-up: cost of equity {percent(o.wacc.costOfEquity)}, after-tax cost of debt {percent(o.wacc.afterTaxCostOfDebt)}, equity weight{" "}
              {percent(o.wacc.equityWeight)}, WACC {percent(o.wacc.wacc)}
            </li>
          )}
        </ul>
      </section>

      <section aria-labelledby="sensitivity-heading">
        <h4 id="sensitivity-heading" className="mb-2 font-medium">
          Sensitivity: base-case value per share
        </h4>
        <div className="overflow-x-auto">
          <table className="text-left text-sm">
            <caption className="sr-only">Value per share by discount rate and {o.sensitivity.columnVariable === "terminalGrowth" ? "terminal growth" : "exit multiple"}</caption>
            <thead className="text-muted">
              <tr>
                <th className="py-1 pr-4 font-normal">Discount rate</th>
                {o.sensitivity.columns.map((col) => (
                  <th key={col} className="py-1 pr-4 font-normal">
                    {o.sensitivity.columnVariable === "terminalGrowth" ? `g ${percent(col)}` : `${col}x`}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {o.sensitivity.cells.map((row, i) => (
                <tr key={o.sensitivity.rows[i]} className="border-t border-border">
                  <th scope="row" className="py-1 pr-4 font-normal">
                    {percent(o.sensitivity.rows[i])}
                  </th>
                  {row.map((cell, j) => (
                    <td key={j} className="py-1 pr-4" title={"error" in cell ? cell.error : undefined}>
                      {"value" in cell ? toDecimal(cell.value).toFixed(2) : "n/a"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="assumptions-heading">
        <h4 id="assumptions-heading" className="mb-2 font-medium">
          Assumptions and notes
        </h4>
        <ul className="flex flex-col gap-1 text-sm">
          {SCENARIO_NAMES.map((s) => (
            <li key={s}>
              <span className="font-medium">{SCENARIO_LABELS[s]}:</span> growth {v.inputs.scenarios[s].years.map((y) => percent(y.revenueGrowth, 1)).join(", ")}; EBIT margin{" "}
              {v.inputs.scenarios[s].years.map((y) => percent(y.ebitMargin, 1)).join(", ")}; discount {percent(v.inputs.scenarios[s].discountRate)}.{" "}
              {v.inputs.scenarios[s].rationale && <span className="text-muted">{v.inputs.scenarios[s].rationale}</span>}
            </li>
          ))}
        </ul>
        {v.notes && <p className="mt-2 whitespace-pre-line text-sm">{v.notes}</p>}
        <p className="mt-2 text-xs text-muted">
          Limitations: annual periods with the first forecast year a full year from the valuation date; a flat tax rate on EBIT; the final forecast year must be a steady
          state. All maths runs in Orion&apos;s tested finance library from the stored inputs, so this version can be reproduced exactly.
        </p>
      </section>
    </article>
  );
}

const RISK_TIER_NAMES: Record<string, string> = Object.fromEntries(RISK_TIER_OPTIONS.map((o) => [o.value, o.label]));

function RiskAndReward({ version: v, requiredReturnPercent, adjustment }: { version: ValuationVersion; requiredReturnPercent: Decimal | null; adjustment: ReturnAdjustment | null }) {
  const adjusted = adjustment?.status === "adjusted" ? adjustment : null;
  const price = v.outputs.price;
  if (!price) return null;
  const atHorizon = price.expectedReturns?.find((h) => h.years === BUY_BELOW_HORIZON_YEARS);
  return (
    <div className="mt-3">
      {v.method === "dcf" && (
        <>
          <h5 className="text-sm font-medium">Return if the forecast is right</h5>
          <p className="text-sm">
            <strong>{price.impliedReturn ? `${percent(price.impliedReturn)} a year` : "No rate fits"}</strong> at today&apos;s price if the base case comes true, whatever the share
            price does meanwhile.
          </p>
        </>
      )}
      <h5 className={v.method === "dcf" ? "mt-3 text-sm font-medium" : "text-sm font-medium"}>Return if the price reaches value by year N, probability-weighted</h5>
      {price.expectedReturns ? (
        <table className="mt-1 text-left text-sm">
          <caption className="sr-only">Yearly return if the price reaches the probability-weighted value by year 1, 3 or 5</caption>
          <thead className="text-muted">
            <tr>
              <th className="py-1 pr-4 font-normal">Price reaches value by</th>
              <th className="py-1 pr-4 font-normal">Weighted value then</th>
              <th className="py-1 pr-4 font-normal">Yearly return</th>
              {adjusted && <th className="py-1 pr-4 font-normal">Read through Orion&apos;s record</th>}
            </tr>
          </thead>
          <tbody>
            {price.expectedReturns.map((h) => (
              <tr key={h.years} className="border-t border-border">
                <th scope="row" className="py-1 pr-4 font-normal">
                  Year {h.years}
                </th>
                <td className="py-1 pr-4">{perShare(h.expectedValue, v.currency)}</td>
                <td className="py-1 pr-4">{percent(h.annualReturn)}</td>
                {adjusted && <td className="py-1 pr-4">{percent(adjustedReturn(h.annualReturn, adjusted).toString())}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-sm">{price.expectedReturnsError ?? "Give bear, base and bull probabilities to see these returns."}</p>
      )}
      <p className="mt-1 text-xs text-muted">
        These are not returns to expect: they assume the market closes the gap to value by that year, which it may never do, so a cheap share shows a large one-year figure.
        The bear value is held flat and base and bull grow at {v.method === "risked_nav" ? "the required return" : "their discount rate"} while waiting
        {price.expectedReturns && price.expectedReturnsMethod === undefined ? " (this older version also grew the bear value, method 1)" : ""}.
      </p>
      {adjustment && (
        <p className="mt-2 text-sm" role="note" aria-label="Forecast track record">
          <span className="font-medium">Track record: </span>
          {adjustment.note}{" "}
          <Link href="/research/scorecard#track-record" className="underline">
            See the record
          </Link>
        </p>
      )}
      <BuyBelow expectedValue={atHorizon?.expectedValue ?? null} requiredReturnPercent={requiredReturnPercent} price={price.price} currency={v.currency} />
      <p className="mt-2 text-sm">
        Risk tier: {v.inputs.riskTier ? `${RISK_TIER_NAMES[v.inputs.riskTier] ?? v.inputs.riskTier}. ${v.inputs.riskTierReason ?? ""}` : "not chosen"}
      </p>
    </div>
  );
}

/** The buy-below price (intelligence design, Phase 1): expected 3-year return = required return + 3 points. */
function BuyBelow({ expectedValue, requiredReturnPercent, price, currency }: { expectedValue: string | null; requiredReturnPercent: Decimal | null; price: string; currency: string }) {
  if (!expectedValue) return null;
  if (!requiredReturnPercent) {
    return (
      <p className="mt-2 text-sm">
        Buy-below price: set a required return in your{" "}
        <Link href="/portfolio/policy" className="underline">
          investment policy
        </Link>{" "}
        to see it.
      </p>
    );
  }
  const buy = buyBelowPrice(expectedValue, requiredReturnPercent.dividedBy(100));
  const below = toDecimal(price).lessThanOrEqualTo(buy.price);
  return (
    <p className="mt-2 text-sm">
      <strong>Buy-below price: {perShare(buy.price.toString(), currency)}</strong>. At or below it the probability-weighted {buy.years}-year expected return is at least{" "}
      {percent(buy.targetReturn.toString(), 1)} a year: your required return of {requiredReturnPercent.toString()}% plus {BUY_BELOW_MARGIN.times(100).toString()} points. The price
      of {perShare(price, currency)} is {below ? "at or below it." : "above it, so waiting for a lower price meets the bar."}
    </p>
  );
}

function ReverseLine({ label, output }: { label: string; output: ReverseOutput }) {
  if ("error" in output) return <li>{label}: {output.error}</li>;
  const gap = toDecimal(output.gap);
  return (
    <li>
      {label}: the price needs {percent(output.implied, 1)} a year against your {percent(output.entered, 1)} (
      {gap.abs().lessThan("0.0005") ? "the same" : `${percent(gap.abs().toString(), 1)} ${gap.isNegative() ? "less" : "more"}`})
      {!output.monotonic && " This answer may not be the only one, because the value does not rise steadily with this assumption."}
    </li>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="mt-8 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted">{children}</p>;
}
