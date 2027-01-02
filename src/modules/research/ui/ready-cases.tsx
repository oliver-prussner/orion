import { companyHref } from "@/lib/company-links";
import Link from "next/link";
import type { ReactNode } from "react";
import { shownScore } from "@/core/research/opportunity-ranking";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { pricesRepository, type StoredClose } from "@/core/db/repositories/prices";
import { researchRepository } from "@/core/db/repositories/research";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import { valuationsRepository, type LatestIntrinsicValue } from "@/core/db/repositories/valuations";
import { dateInTimeZone, exactPriceText, priceText, signedPercent, toDecimal, type CurrencyCode, type Decimal, type DecimalInput, type PlainDate } from "@/core/finance";
import type { PortfolioDatabase } from "@/core/portfolio";
import type { NewCompany } from "@/core/research/new-companies-load";
import { verdictWords } from "@/core/research/opportunity-words";
import { loadPickPrice, type CompanyPickPrice } from "@/core/research/pick-price";
import type { ProposedScores } from "@/core/research/proposed-scores";
import { caseDraftIds } from "@/core/research/waiting";
import { scenarioValues, type ValuationInputs } from "@/core/valuation/inputs";
import { shortDate } from "@/lib/ui/dates";
import { DismissButton, Dismissable } from "@/lib/ui/dismissable";
import { Unfolds } from "@/lib/ui/kit";
import { PickPriceLine } from "./pick-price-line";
import { AcceptCaseForm } from "./ready-case-form";
import { bringBackWorkAction, dismissWorkAction } from "./waiting-actions";

const PART_LINK = "inline-flex min-h-11 items-center underline";
export const BEAR_WORDS = { strong: "strong", moderate: "moderate", weak: "weak", insufficient_evidence: "not enough evidence to judge" } as const;

/** To the cent, or a tenth of a cent under a dollar, where a cent is too coarse. */
function perShare(amount: DecimalInput, currency: CurrencyCode): string {
  const d = toDecimal(amount);
  return d.abs().lessThan(1) && !d.isZero() ? `${d.isNegative() ? "\u2212" : ""}${priceText(toDecimal(0), currency).replace("0.00", d.abs().toFixed(3))}` : priceText(d, currency);
}

export interface Worth {
  readonly bear: string;
  readonly base: string;
  readonly bull: string;
  /** The likely value and its currency, to set against the price. */
  readonly likely: Decimal;
  readonly currency: CurrencyCode;
}

function worthOf(bear: DecimalInput, base: DecimalInput, bull: DecimalInput, currency: CurrencyCode): Worth {
  return { bear: perShare(bear, currency), base: perShare(base, currency), bull: perShare(bull, currency), likely: toDecimal(base), currency };
}

/** What the valuation ollie already accepted says. */
export const savedWorth = (v: LatestIntrinsicValue): Worth => worthOf(v.low, v.valuePerShare, v.high, v.currency);

/** What a drafted valuation says one share is worth. */
export function draftWorth(inputs: ValuationInputs): Worth {
  const { bear, base, bull } = scenarioValues(inputs);
  return worthOf(bear, base, bull, inputs.currency);
}

export const lastPrice = (close: StoredClose | undefined, today: PlainDate) => (close ? `${exactPriceText(toDecimal(close.close), close.currency)} on ${shortDate(close.date, today)}` : null);

/** Three values a share could be worth, against the last price. */
export function WorthPerShare({ value, price }: { value: Worth; price: string | null }) {
  return (
    <>
      <dl className="grid grid-cols-3 gap-3 border-y border-border py-3">
        {(
          [
            ["If it goes badly", value.bear],
            ["Most likely", value.base],
            ["If it goes well", value.bull],
          ] as const
        ).map(([label, amount]) => (
          <div key={label} className="flex flex-col justify-between">
            <dt className="text-[0.8125rem] text-muted">{label}</dt>
            <dd className="figure font-semibold">{amount}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-[0.84375rem] text-muted">Worth per share. {price ? `Last price ${price}.` : "No price stored yet."}</p>
    </>
  );
}

/**
 * What a yes or no needs, without opening the card (D-143): how far the likely
 * value is from the price, how strong the case against is, and the draft score.
 */
export function KeyFacts({ value, close, verdict, score }: { value: Worth | null; close: StoredClose | undefined; verdict: keyof typeof BEAR_WORDS | null; score: Decimal | null }) {
  const price = close && toDecimal(close.close);
  const gap = value && price?.greaterThan(0) && close?.currency === value.currency ? value.likely.dividedBy(price).minus(1) : null;
  const facts = [
    ["Worth vs price", gap ? <span className={`figure ${gap.times(100).toDecimalPlaces(0).isZero() ? "" : gap.isNegative() ? "text-negative" : "text-positive"}`}>{signedPercent(gap, 0)}</span> : "Not known"],
    ["Case against", verdict ? { strong: "Strong", moderate: "Moderate", weak: "Weak", insufficient_evidence: "Unclear" }[verdict] : "None yet"],
    ["Draft score", score ? <span className="figure">{score.toFixed(0)}</span> : "None yet"],
  ] as const;
  return (
    <div className="w-full">
      <dl className="grid grid-cols-3 gap-3">
        {facts.map(([label, answer]) => (
          <div key={label} className="flex flex-col justify-between">
            <dt className="text-[0.8125rem] text-muted">{label}</dt>
            <dd className="text-[1.0625rem] font-semibold">{answer}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-[0.84375rem] text-muted">
        {[close ? `Price ${exactPriceText(toDecimal(close.close), close.currency)}` : "No price yet", value && `likely worth ${value.base}`, value && `bad case ${value.bear}`].filter(Boolean).join(" · ")}
      </p>
    </div>
  );
}

interface CaseView {
  readonly company: NewCompany;
  readonly summary: string | null;
  readonly researchId: string | null;
  readonly value: Worth | null;
  readonly close: StoredClose | undefined;
  readonly price: string | null;
  readonly bear: { id: string; verdict: keyof typeof BEAR_WORDS; summary: string } | null;
  readonly scores: string | null;
  readonly pick: CompanyPickPrice | null;
}

async function loadCase(db: PortfolioDatabase, userId: string, company: NewCompany, now: Date): Promise<CaseView> {
  const id = company.securityId;
  const today = dateInTimeZone(now, "Australia/Sydney");
  const research = researchRepository(db, userId);
  const [status, closes, drafts, values, bears, runs] = await Promise.all([
    research.statusBySecurity([id], today),
    pricesRepository(db).latestCloses([id], today),
    valuationDraftsRepository(db, userId).pending(id),
    valuationsRepository(db, userId).latestIntrinsicValues([id]),
    bearCasesRepository(db, userId).list(id),
    scoreRunsRepository(db, userId).latestBySecurity([id]),
  ]);
  const s = status.get(id);
  const researchId = s && s.status !== "none" ? s.versionId : null;
  const run = runs.get(id);
  const decided = company.next.step === "decide" ? run?.opportunity : undefined;
  const [summary, pick] = await Promise.all([researchId ? research.versionSummary(researchId) : null, decided ? loadPickPrice(db, userId, id, today, decided) : null]);
  const close = closes.get(id);
  const draft = drafts.find((d) => d.id === company.draftIds.valuation);
  const saved = values.get(id);
  let value: CaseView["value"] = null;
  if (draft) {
    value = draftWorth(draft.inputs);
  } else if (saved) {
    value = savedWorth(saved);
  }
  const bear = bears.find((b) => (company.draftIds.bearCase ? b.id === company.draftIds.bearCase : b.status === "published")) ?? null;
  const outOf100 = (total: { toFixed(n: number): string } | null | undefined) => (total ? `${total.toFixed(1)} of 100` : "not enough evidence");
  return {
    company,
    summary,
    researchId,
    value,
    close,
    price: lastPrice(close, today),
    bear: bear && { id: bear.id, verdict: bear.verdict, summary: bear.summary },
    scores:
      decided
        ? `Orion's verdict: ${verdictWords(decided.verdict ?? { action: "insufficient_evidence" })}. Quality ${outOf100(run?.quality?.total)}, opportunity ${outOf100(shownScore(decided))}.`
        : null,
    pick,
  };
}

/** What ReadyCases shows, loaded apart so that a screen can read it beside its other parts. */
export function loadCases(db: PortfolioDatabase, userId: string, companies: readonly NewCompany[], now: Date): Promise<CaseView[]> {
  return Promise.all(companies.map((c) => loadCase(db, userId, c, now)));
}

/** New companies whose whole case is written: accept or dismiss each with one press, or read it first (D-071, D-143). */
export function ReadyCases({ cases, scores, canDismiss }: { canDismiss: boolean; cases: readonly CaseView[]; scores: ReadonlyMap<string, ProposedScores> }) {
  return (
    <section aria-labelledby="ready-cases" className="min-w-0">
      <h2 id="ready-cases" className="text-lg font-semibold">
        New companies ready for you
      </h2>
      <p className="mt-1 max-w-prose text-[0.9375rem] text-muted">Orion found these and Claude wrote the case for each. Accept one and Orion gives its verdict.</p>
      <ul className="mt-3 grid grid-cols-1 items-start gap-3 text-[0.9375rem] lg:grid-cols-2" aria-labelledby="ready-cases">
        {cases.map((v) => {
          const c = v.company;
          const waits = c.next.step === "review_drafts";
          const card = (
            <div className="card flex flex-col items-start gap-2.5 p-4 *:max-w-full">
              <div>
                <h3 className="text-[1.0625rem] leading-snug font-semibold">
                  <Link href={companyHref(c.securityId)} className="tap">
                    {c.name}
                  </Link>
                </h3>
                <p className="mt-0.5 text-[0.84375rem] text-muted">{c.security}</p>
              </div>
              {v.scores && <p className="font-semibold">{v.scores}</p>}
              {v.pick && <PickPriceLine pick={v.pick} />}
              {waits ? (
                <>
                  <KeyFacts value={v.value} close={v.close} verdict={v.bear?.verdict ?? null} score={shownScore(scores.get(c.securityId)?.runs.opportunity)} />
                  <div className="mt-1 flex flex-wrap items-center gap-3">
                    <AcceptCaseForm securityId={c.securityId} label={c.security} drafts={{ ...c.draftIds }} />
                    <DismissButton label={`Dismiss ${c.name}`} />
                  </div>
                </>
              ) : (
                <p>
                  Accepted.{" "}
                  <Link href={companyHref(c.securityId, "idea-pipeline")} className="font-semibold underline">
                    Record what you decide
                  </Link>{" "}
                  to take it off this list.
                </p>
              )}
              <ReadFirst label={waits ? undefined : "Read it again"}>
                {v.value && (
                  <div className="w-full">
                    <WorthPerShare value={v.value} price={v.price} />
                  </div>
                )}
                {v.summary && <p className="leading-relaxed">{v.summary}</p>}
                {v.bear && (
                  <div>
                    <h4 className="font-semibold">The case against it ({BEAR_WORDS[v.bear.verdict]})</h4>
                    <p className="mt-1 leading-relaxed">{v.bear.summary}</p>
                  </div>
                )}
                <p className="flex flex-wrap gap-x-5 font-medium">
                  {v.researchId && (
                    <Link href={`/research/${v.researchId}`} className={PART_LINK}>
                      Report
                    </Link>
                  )}
                  <Link href={`/valuation?security=${c.securityId}${c.draftIds.valuation ? `&draft=${c.draftIds.valuation}` : ""}`} className={PART_LINK}>
                    Valuation
                  </Link>
                  {v.bear && (
                    <Link href={`/research/bear-case/${v.bear.id}`} className={PART_LINK}>
                      Case against
                    </Link>
                  )}
                  <Link href={companyHref(c.securityId, "scores")} className={PART_LINK}>
                    Scores
                  </Link>
                  {c.draftIds.statements.length > 0 && (
                    <Link href="/research/statements#drafts" className={PART_LINK}>
                      Accounts from its report
                    </Link>
                  )}
                </p>
              </ReadFirst>
            </div>
          );
          return (
            <li key={c.securityId} id={`company-${c.securityId}`} className="scroll-mt-4">
              {waits && canDismiss ? (
                <Dismissable doneText={`${c.name} dismissed.`} action={dismissWorkAction} undo={bringBackWorkAction} fields={{ securityId: c.securityId, draftId: caseDraftIds(c) }}>
                  {card}
                </Dismissable>
              ) : (
                card
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Everything behind a card's yes or no, folded so the list stays quick to get through. */
export function ReadFirst({ label = "Read it first", children }: { label?: string; children: ReactNode }) {
  return (
    <details className="group/topic -mb-2.5 w-full">
      <summary className="flex min-h-11 items-center gap-2 font-semibold">
        {label}
        <Unfolds />
      </summary>
      <div className="flex flex-col items-start gap-2.5 pt-1 pb-3 *:max-w-full">{children}</div>
    </details>
  );
}
