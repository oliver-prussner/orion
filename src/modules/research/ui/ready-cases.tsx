import { companyHref } from "@/lib/company-links";
import Link from "next/link";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { pricesRepository, type StoredClose } from "@/core/db/repositories/prices";
import { researchRepository } from "@/core/db/repositories/research";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { dateInTimeZone, priceText, toDecimal, type CurrencyCode, type DecimalInput, type PlainDate } from "@/core/finance";
import type { PortfolioDatabase } from "@/core/portfolio";
import type { NewCompany } from "@/core/research/new-companies-load";
import { verdictWords } from "@/core/research/opportunity-words";
import { loadPickPrice, type CompanyPickPrice } from "@/core/research/pick-price";
import { scenarioValues, type ValuationInputs } from "@/core/valuation/inputs";
import { shortDate } from "@/lib/ui/dates";
import { Tag } from "@/lib/ui/kit";
import { PickPriceLine } from "./pick-price-line";
import { AcceptCaseForm } from "./ready-case-form";

const PART_LINK = "inline-flex min-h-11 items-center underline";
export const BEAR_WORDS = { strong: "strong", moderate: "moderate", weak: "weak", insufficient_evidence: "not enough evidence to judge" } as const;

/** To the cent, or a tenth of a cent under a dollar, where a cent is too coarse. */
function perShare(amount: DecimalInput, currency: CurrencyCode): string {
  const d = toDecimal(amount);
  return d.abs().lessThan(1) && !d.isZero() ? `${d.isNegative() ? "\u2212" : ""}${priceText(toDecimal(0), currency).replace("0.00", d.abs().toFixed(3))}` : priceText(d, currency);
}

interface Worth {
  readonly bear: string;
  readonly base: string;
  readonly bull: string;
}

/** What a drafted valuation says one share is worth. */
export function draftWorth(inputs: ValuationInputs): Worth {
  const { bear, base, bull } = scenarioValues(inputs);
  return { bear: perShare(bear, inputs.currency), base: perShare(base, inputs.currency), bull: perShare(bull, inputs.currency) };
}

export const lastPrice = (close: StoredClose | undefined, today: PlainDate) => (close ? `${perShare(close.close, close.currency)} on ${shortDate(close.date, today)}` : null);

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

interface CaseView {
  readonly company: NewCompany;
  readonly summary: string | null;
  readonly researchId: string | null;
  readonly value: Worth | null;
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
    value = { bear: perShare(saved.low, saved.currency), base: perShare(saved.valuePerShare, saved.currency), bull: perShare(saved.high, saved.currency) };
  }
  const bear = bears.find((b) => (company.draftIds.bearCase ? b.id === company.draftIds.bearCase : b.status === "published")) ?? null;
  const outOf100 = (total: { toFixed(n: number): string } | null | undefined) => (total ? `${total.toFixed(1)} of 100` : "not enough evidence");
  return {
    company,
    summary,
    researchId,
    value,
    price: lastPrice(close, today),
    bear: bear && { id: bear.id, verdict: bear.verdict, summary: bear.summary },
    scores:
      decided
        ? `Orion's verdict: ${verdictWords(decided.verdict ?? { action: "insufficient_evidence" })}. Quality ${outOf100(run?.quality?.total)}, opportunity ${outOf100(decided.total)}.`
        : null,
    pick,
  };
}

/** What ReadyCases shows, loaded apart so that a screen can read it beside its other parts. */
export function loadCases(db: PortfolioDatabase, userId: string, companies: readonly NewCompany[], now: Date): Promise<CaseView[]> {
  return Promise.all(companies.map((c) => loadCase(db, userId, c, now)));
}

/** New companies whose whole case is written: read it, accept it with one button, then see Orion's verdict (D-071). */
export function ReadyCases({ cases }: { cases: readonly CaseView[] }) {
  return (
    <section aria-labelledby="ready-cases" className="min-w-0">
      <h2 id="ready-cases" className="text-lg font-semibold">
        New companies ready for you
      </h2>
      <p className="mt-1 max-w-prose text-[0.9375rem] text-muted">
        Orion found these and Claude wrote the case for each. Accept one and it becomes yours as written, and Orion gives its verdict. Nothing here buys anything.
      </p>
      <ul className="mt-3 flex flex-col gap-4 text-[0.9375rem]" aria-labelledby="ready-cases">
        {cases.map(({ company: c, ...v }) => (
          <li key={c.securityId} id={`case-${c.securityId}`} className="card scroll-mt-4 p-4">
            {c.next.step === "review_drafts" && <Tag tone="attention">Waiting for you</Tag>}
            <h3 className="mt-1.5 text-lg leading-snug font-semibold">
              <Link href={companyHref(c.securityId)} className="tap">{c.name}</Link>
              <span className="block text-[0.84375rem] font-normal text-muted">{c.security}</span>
            </h3>
            {v.scores && <p className="mt-2 font-semibold">{v.scores}</p>}
            {v.pick && (
              <div className="mt-1">
                <PickPriceLine pick={v.pick} />
              </div>
            )}
            {v.value && (
              <div className="mt-3">
                <WorthPerShare value={v.value} price={v.price} />
              </div>
            )}
            {v.summary && <p className="mt-3 leading-relaxed">{v.summary}</p>}
            {v.bear && (
              <details className="mt-1">
                <summary className="flex min-h-11 items-center font-semibold">The case against it ({BEAR_WORDS[v.bear.verdict]})</summary>
                <p className="leading-relaxed">{v.bear.summary}</p>
              </details>
            )}
            <p className="mt-1 flex flex-wrap gap-x-5 font-medium">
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
                  Bear case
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
            {c.next.step === "review_drafts" ? (
              <AcceptCaseForm securityId={c.securityId} label={c.security} drafts={{ ...c.draftIds }} />
            ) : (
              <p className="mt-2">
                Accepted.{" "}
                <Link href={companyHref(c.securityId, "idea-pipeline")} className="font-semibold underline">
                  Record what you decide
                </Link>{" "}
                to take it off this list.
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
