import Link from "next/link";
import { cashFlowReportsRepository } from "@/core/db/repositories/cash-flows";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { peerSetsRepository } from "@/core/db/repositories/peer-sets";
import { pricesRepository } from "@/core/db/repositories/prices";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { valuationDraftsRepository, type ValuationDraft } from "@/core/db/repositories/valuation-drafts";
import { valuationsRepository, type ValuationVersion } from "@/core/db/repositories/valuations";
import { getDb } from "@/core/db/server";
import { mergeStatements, toDecimal } from "@/core/finance";
import { returnAdjustment } from "@/core/predictions";
import { loadTrackRecord } from "@/core/predictions/load-track-record";
import { companyStatements } from "@/core/statements/figures";
import { runValuation } from "@/core/valuation/inputs";
import { companyHistory, marketImpliedExpectations, priceNow } from "@/core/valuation/market-implied";
import { companyHref } from "@/lib/company-links";
import { datesInWords, shortDate, savedDay } from "@/lib/ui/dates";
import { CompanyGlide } from "@/lib/ui/company-glide";
import { PageTitle, Section, TabBar } from "@/lib/ui/kit";
import { SegmentLinks } from "@/lib/ui/segments";
import { explorerInputsToForm } from "../services/explorer-form";
import { explorerPrefillFromCashFlows } from "../services/explorer-prefill";
import { inputsToForm, type FormValues } from "../services/form-inputs";
import { prefillFromStatements } from "../services/prefill";
import { discardValuationDraftAction } from "./actions";
import { comparablesVersionsRepository } from "@/core/db/repositories/comparables-versions";
import { ComparablesSection } from "./comparables-section";
import { ExplorerForm } from "./explorer-form";
import { shareText } from "./format";
import { PeersSection } from "./peers-section";
import { Problem } from "./problem";
import { ValuationForm } from "./valuation-form";
import { VersionValue, type ComparePrice } from "./version-value";
import { VersionWorkings } from "./version-workings";

export const PARTS = ["value", "workings", "peers", "new"] as const;
export type Part = (typeof PARTS)[number];

const sydneyToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(new Date());
const dated = (date: string) => `${shortDate(date)} ${date.slice(0, 4)}`;

/** One company's valuation, in up to four parts: what it is worth, the workings, its peers, and the form for a new version. */
export async function SecurityView({
  securityId,
  shownVersion,
  userId,
  part: chosenPart,
  peersError,
  comparablesError,
  draftId,
  method: chosenMethod,
}: {
  securityId: string;
  shownVersion: ValuationVersion | null;
  userId: string;
  part?: Part;
  peersError?: string;
  comparablesError?: string;
  draftId?: string;
  /** The new-version form's method; defaults to the latest version's. */
  method?: ValuationVersion["method"];
}) {
  const db = getDb();
  const security = (await securityMasterRepository(db).findByIdsWithExchange([securityId])).get(securityId);
  if (!security) return <Problem>That company was not found.</Problem>;
  const versions = await valuationsRepository(db, userId).listVersions(securityId);
  const shown = shownVersion ?? versions[0] ?? null;
  const close = (await pricesRepository(db).latestCloses([securityId])).get(securityId);
  // Orion's suggested return until ollie saves one, as on the company page and the list.
  const policy = await investmentPolicyRepository(db, userId).effective();
  // Orion's own forecast record for this method and sector (learning from past forecasts).
  const [trackRecord, sectorOf] = await Promise.all([loadTrackRecord(db, userId), sectorsRepository(db, userId).forSecurities([securityId])]);
  const adjustment = shown ? returnAdjustment(trackRecord, shown.method, sectorOf.get(securityId) ?? null) : null;
  const peerSet = await peerSetsRepository(db, userId).getForSecurity(securityId);
  const compared = (await comparablesVersionsRepository(db, userId).listVersions(securityId))[0] ?? null;
  const comparedByClaude = compared?.inputs.madeBy === "claude" && !peerSet?.peers.length;
  const drafts = await valuationDraftsRepository(db, userId).pending(securityId);
  const openDraft = draftId ? drafts.find((d) => d.id === draftId) : undefined;

  let defaults: FormValues;
  let dataSnapshot: Record<string, unknown>;
  let history: { fiscalPeriod: string; metric: string; value: string | null }[] = [];
  const statements = companyStatements(await financialStatementsRepository(db).listForSecurity(securityId, { periodLength: "annual" }));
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
    defaults = { ...inputsToForm(openDraft.inputs), notes: openDraft.notes ?? "", changeSummary: `From ${openDraft.source}'s draft of ${savedDay(openDraft.createdAt)}` };
    dataSnapshot = { startedFrom: `draft ${openDraft.id}`, proposedBy: openDraft.source, ...(prefill?.snapshot ?? {}) };
  }
  if (close) {
    defaults = { ...defaults, price: close.close.toString(), priceDate: close.date };
    dataSnapshot = { ...dataSnapshot, price: { close: close.close.toString(), date: close.date, currency: close.currency, provider: close.provider } };
  }

  const first = versions.length === 0;
  // A draft or a chosen method is a link to the form; without a version there is nothing else to show first.
  const wanted = chosenPart ?? (openDraft || chosenMethod ? "new" : "value");
  const part: Part = first && wanted !== "peers" ? "new" : wanted;
  const address = shownVersion ? `/valuation?version=${shownVersion.id}` : `/valuation?security=${securityId}`;
  const names: Record<Part, string> = { value: "Value", workings: "Workings", peers: "Peers", new: first ? "First valuation" : "New version" };
  const against: ComparePrice | null = !shown
    ? null
    : close && close.currency === shown.currency
      ? { price: close.close, date: close.date }
      : shown.outputs.price
        ? { price: toDecimal(shown.outputs.price.price), date: shown.outputs.price.priceDate ?? null }
        : null;

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={<CompanyGlide id={securityId} part="name" text={security.name} />} back={{ href: "/valuation", label: "Valuations" }}>
        <p>
          {security.exchangeCode}:{security.ticker}. {shown ? `Version ${shown.versionNumber}, valued ${dated(shown.asOf)}.` : "Not valued yet."}{" "}
          <Link href={companyHref(securityId)} className="tap font-semibold text-accent">
            Company page
          </Link>
        </p>
        {shown?.changeSummary && <p className="mt-1">Changed: {datesInWords(shown.changeSummary, shown.asOf)}</p>}
      </PageTitle>
      <TabBar label="Valuation" tabs={PARTS.filter((p) => !first || p === "peers" || p === "new").map((p) => ({ href: `${address}&show=${p}`, label: names[p], current: p === part }))} />

      {drafts.length > 0 && <Drafts securityId={securityId} drafts={drafts} openDraftId={part === "new" ? openDraft?.id : undefined} />}

      {part === "value" && shown && (
        <>
          <VersionValue version={shown} against={against} requiredReturnPercent={policy.requiredReturnPercent} suggested={policy.versionNumber === 0} adjustment={adjustment} marketImplied={marketImplied} />
          {compared && (
            <p className="text-[0.9375rem] text-muted">
              Priced like similar companies on {dated(compared.asOf)}, a share would be {shareText(compared.mid, compared.currency)}. That is what the market pays, not what it is worth.{" "}
              <Link href={`${address}&show=peers`} className="tap font-semibold text-accent">
                See the comparison
              </Link>
            </p>
          )}
          <Versions versions={versions} shownId={shown.id} />
        </>
      )}
      {part === "workings" && shown && <VersionWorkings version={shown} history={history} />}
      {part === "peers" && (
        <>
          {!comparedByClaude && <PeersSection securityId={securityId} exchangeCode={security.exchangeCode} peerSet={peerSet} error={peersError} />}
          <ComparablesSection db={db} userId={userId} securityId={securityId} asOf={sydneyToday()} error={comparablesError} />
          {comparedByClaude && <PeersSection securityId={securityId} exchangeCode={security.exchangeCode} peerSet={peerSet} error={peersError} compared />}
        </>
      )}
      {part === "new" && (
        <Section title={names.new} id="new-heading">
          <div className="md:max-w-md">
            <SegmentLinks
              label="Valuation method"
              links={[
                { href: `/valuation?security=${securityId}&method=dcf`, label: "Cash flows", current: method === "dcf" },
                { href: `/valuation?security=${securityId}&method=risked_nav`, label: "Explorer", current: method === "risked_nav" },
              ]}
            />
          </div>
          <p className="mt-3 mb-6 max-w-prose text-[0.9375rem] text-muted">
            {openDraft
              ? "Filled from the draft above. Check every assumption and its sources before you save; saving makes it your version."
              : method === "risked_nav"
                ? "For a company whose projects don't earn yet. Each is valued as if developed and weighted by the chance it is; if it goes badly every project fails, and if it goes well every one is built. Cash still to raise is assumed issued at the raise price, which dilutes existing shares."
                : startFrom
                  ? `Starts from version ${startFrom.versionNumber}. Change what is different and save.`
                  : prefill
                    ? `Base-year figures and last year's ratios come from the stored ${prefill.snapshot.baseYear as string} statements. Revenue growth and discount rates are yours to set.`
                    : "No financial statements are stored for this company, so enter the base-year figures from its annual report."}
          </p>
          {method === "risked_nav" ? (
            <ExplorerForm securityId={securityId} defaults={defaults} dataSnapshot={JSON.stringify(dataSnapshot)} asOf={sydneyToday()} isFirstVersion={first} />
          ) : (
            <ValuationForm
              key={openDraft?.id ?? "fresh"}
              securityId={securityId}
              defaults={defaults}
              dataSnapshot={JSON.stringify(dataSnapshot)}
              asOf={sydneyToday()}
              isFirstVersion={first}
              draftId={openDraft?.id}
            />
          )}
        </Section>
      )}
    </div>
  );
}

function Versions({ versions, shownId }: { versions: readonly ValuationVersion[]; shownId: string }) {
  return (
    <Section title="Versions">
      <ul className="card divide-y divide-border px-4 text-[0.9375rem]">
        {versions.map((v) => (
          <li key={v.id}>
            <Link href={`/valuation?version=${v.id}`} aria-current={v.id === shownId ? "page" : undefined} className="flex min-h-11 items-start justify-between gap-3 py-3 leading-snug">
              <span className="min-w-0">
                <span className="font-semibold">Version {v.versionNumber}</span>
                {v.id === shownId && <span className="text-muted"> (shown)</span>}
                <span className="mt-0.5 block text-[0.84375rem] text-muted">
                  {dated(v.asOf)}
                  {v.changeSummary && `. ${datesInWords(v.changeSummary, v.asOf)}`}
                </span>
              </span>
              <span className="figure shrink-0 font-semibold">{shareText(v.baseValuePerShare, v.currency)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** Connector drafts waiting for ollie (issue #249): open one in the form, or discard it. */
function Drafts({ securityId, drafts, openDraftId }: { securityId: string; drafts: readonly ValuationDraft[]; openDraftId?: string }) {
  return (
    <section aria-labelledby="drafts-heading" className="card p-4 text-[0.9375rem]">
      <span className="rounded bg-attention-surface px-2 py-0.5 text-[0.8125rem] font-semibold text-attention-ink">Waiting for you</span>
      <h2 id="drafts-heading" className="mt-2 text-lg font-semibold">
        {drafts.length === 1 ? "A proposed valuation" : `${drafts.length} proposed valuations`}
      </h2>
      <p className="mt-1 text-muted">It counts once you check it and save it as a version.</p>
      <ul className="mt-3 flex flex-col gap-4">
        {drafts.map((d) => {
          const outputs = runValuation(d.inputs);
          return (
            <li key={d.id} className="border-t border-border pt-3">
              <dl className="grid grid-cols-3 gap-3 tabular-nums">
                {(["bear", "base", "bull"] as const).map((s) => (
                  <div key={s}>
                    <dt className="text-[0.84375rem] text-muted">{{ bear: "If it goes badly", base: "Most likely", bull: "If it goes well" }[s]}</dt>
                    <dd className="figure font-semibold">{shareText(outputs.scenarios[s].valuePerShare, outputs.currency)}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-[0.84375rem] text-muted">
                {d.source}, {dated(savedDay(d.createdAt))}
              </p>
              {d.notes && <p className="mt-2 leading-relaxed whitespace-pre-line">{d.notes}</p>}
              <div className="mt-3 flex flex-wrap items-center gap-3">
                {d.id === openDraftId ? (
                  <span className="text-muted">Open in the form below.</span>
                ) : (
                  <Link href={`/valuation?security=${securityId}&draft=${d.id}`} className="btn-primary">
                    Check and save
                  </Link>
                )}
                <form action={discardValuationDraftAction}>
                  <input type="hidden" name="draftId" value={d.id} />
                  <input type="hidden" name="securityId" value={securityId} />
                  <button type="submit" className="min-h-11 rounded-lg border border-border-strong px-4 font-semibold">
                    Discard
                  </button>
                </form>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
