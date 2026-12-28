import { companyHref } from "@/lib/company-links";
import Link from "next/link";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { pricesRepository } from "@/core/db/repositories/prices";
import { researchRepository } from "@/core/db/repositories/research";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { dateInTimeZone, toDecimal, type CurrencyCode, type DecimalInput } from "@/core/finance";
import type { PortfolioDatabase } from "@/core/portfolio";
import type { NewCompany } from "@/core/research/new-companies-load";
import { OPPORTUNITY_ACTION_WORDS } from "@/core/research/opportunity-words";
import { runValuation } from "@/core/valuation/inputs";
import { AcceptCaseForm } from "./ready-case-form";

const BEAR_WORDS = { strong: "strong", moderate: "moderate", weak: "weak", insufficient_evidence: "not enough evidence to judge" } as const;

/** To the cent, or a tenth of a cent under a dollar, where a cent is too coarse. */
function perShare(amount: DecimalInput, currency: CurrencyCode): string {
  const d = toDecimal(amount);
  return `${currency} ${d.toFixed(d.abs().lessThan(1) ? 3 : 2)}`;
}

interface CaseView {
  readonly company: NewCompany;
  readonly summary: string | null;
  readonly researchId: string | null;
  readonly value: { bear: string; base: string; bull: string } | null;
  readonly price: string | null;
  readonly bear: { id: string; verdict: keyof typeof BEAR_WORDS; summary: string } | null;
  readonly scores: string | null;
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
  const version = researchId ? await research.getVersion(researchId) : null;
  const close = closes.get(id);
  const draft = drafts.find((d) => d.id === company.draftIds.valuation);
  const saved = values.get(id);
  let value: CaseView["value"] = null;
  if (draft) {
    const { bear, base, bull } = runValuation(draft.inputs).scenarios;
    value = { bear: perShare(bear.valuePerShare, draft.inputs.currency), base: perShare(base.valuePerShare, draft.inputs.currency), bull: perShare(bull.valuePerShare, draft.inputs.currency) };
  } else if (saved) {
    value = { bear: perShare(saved.low, saved.currency), base: perShare(saved.valuePerShare, saved.currency), bull: perShare(saved.high, saved.currency) };
  }
  const bear = bears.find((b) => (company.draftIds.bearCase ? b.id === company.draftIds.bearCase : b.status === "published")) ?? null;
  const run = runs.get(id);
  const outOf100 = (total: { toFixed(n: number): string } | null | undefined) => (total ? `${total.toFixed(1)} of 100` : "not enough evidence");
  return {
    company,
    summary: version?.version.summary ?? null,
    researchId,
    value,
    price: close ? `${perShare(close.close, close.currency)} on ${close.date}` : null,
    bear: bear && { id: bear.id, verdict: bear.verdict, summary: bear.summary },
    scores:
      company.next.step === "decide" && run?.opportunity
        ? `Orion's verdict: ${OPPORTUNITY_ACTION_WORDS[run.opportunity.verdict?.action ?? "insufficient_evidence"]}. Quality ${outOf100(run.quality?.total)}, opportunity ${outOf100(run.opportunity.total)}.`
        : null,
  };
}

/** New companies whose whole case is written: read it, accept it with one button, then see Orion's verdict (D-071). */
export async function ReadyCases({ db, userId, companies, now }: { db: PortfolioDatabase; userId: string; companies: readonly NewCompany[]; now: Date }) {
  const ready = companies.filter((c) => c.next.who === "ollie");
  if (ready.length === 0) return null;
  const cases = await Promise.all(ready.map((c) => loadCase(db, userId, c, now)));
  return (
    <section aria-labelledby="ready-cases">
      <h2 id="ready-cases" className="text-lg font-semibold">
        New companies ready for you
      </h2>
      <p className="mt-1 max-w-3xl text-sm text-muted">
        Orion found these and Claude wrote the case for each. Accepting one makes its research, valuation, bear case and scores yours as written, and Orion then gives its verdict. Open any part to check or change it first. Nothing here buys anything.
      </p>
      <ul className="mt-3 flex flex-col gap-4 text-sm" aria-labelledby="ready-cases">
        {cases.map(({ company: c, ...v }) => (
          <li key={c.securityId} id={`case-${c.securityId}`} className="card p-4">
            <h3 className="font-semibold">
              <Link href={companyHref(c.securityId)} className="underline">
                {c.security}
              </Link>{" "}
              <span className="font-normal text-muted">{c.name}</span>
            </h3>
            {v.scores && <p className="mt-2 font-medium">{v.scores}</p>}
            {v.summary && <p className="mt-2">{v.summary}</p>}
            <dl className="mt-3 flex flex-col gap-2">
              {v.value && (
                <div>
                  <dt className="font-medium">Worth per share</dt>
                  <dd>
                    {v.value.base} in the base case, {v.value.bear} if it goes badly, {v.value.bull} if it goes well. {v.price ? `Last price ${v.price}.` : "No price stored yet."}
                  </dd>
                </div>
              )}
              {v.bear && (
                <div>
                  <dt className="font-medium">The case against it ({BEAR_WORDS[v.bear.verdict]})</dt>
                  <dd>{v.bear.summary}</dd>
                </div>
              )}
            </dl>
            <p className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
              {v.researchId && (
                <Link href={`/research/${v.researchId}`} className="underline">
                  Read the research
                </Link>
              )}
              <Link href={`/valuation?security=${c.securityId}${c.draftIds.valuation ? `&draft=${c.draftIds.valuation}` : ""}`} className="underline">
                Check the valuation
              </Link>
              {v.bear && (
                <Link href={`/research/bear-case/${v.bear.id}`} className="underline">
                  Read the bear case
                </Link>
              )}
              <Link href={companyHref(c.securityId, "scores")} className="underline">
                See the scores
              </Link>
            </p>
            {c.next.step === "review_drafts" ? (
              <AcceptCaseForm securityId={c.securityId} label={c.security} drafts={{ ...c.draftIds }} />
            ) : (
              <p className="mt-3">
                Accepted.{" "}
                <Link href={companyHref(c.securityId, "idea-pipeline")} className="underline">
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
