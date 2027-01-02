import { WatchCompany } from "./watch-form";
import { CompanyGlide } from "@/lib/ui/company-glide";
import Link from "next/link";
import { shownScore } from "@/core/research/opportunity-ranking";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { credibilityRepository } from "@/core/db/repositories/credibility";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import type { ReportListItem } from "@/core/db/repositories/research";
import { pricesRepository } from "@/core/db/repositories/prices";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { scoreDraftsRepository } from "@/core/db/repositories/score-drafts";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { statementDraftsRepository } from "@/core/db/repositories/statement-drafts";
import { valuationDraftsRepository, type ValuationDraft } from "@/core/db/repositories/valuation-drafts";
import { valuationsRepository, type LatestIntrinsicValue } from "@/core/db/repositories/valuations";
import { followedSecurityIds } from "@/core/db/repositories/watchlists";
import type { getDb } from "@/core/db/server";
import { loadCalendar } from "@/core/catalysts/load";
import { dateStanding, dateTitle } from "@/core/catalysts/words";
import { addDays, groupDigits, plainDate, priceChange, priceScale, priceText, signedPercent, toDecimal, ValuationError, type Decimal, type PlainDate } from "@/core/finance";
import { expectsText } from "@/core/portfolio/expected-return-words";
import { expectedReturnsNow } from "@/core/portfolio/expected-returns";
import { portfolioSnapshot, type PortfolioSnapshot } from "@/core/portfolio";
import { keptText } from "@/core/research/promise-words";
import { verdictTitle } from "@/core/research/opportunity-words";
import { buyBelowFromExpected } from "@/core/research/opportunity-cards";
import { HAPPENED } from "@/core/research/timeline";
import { loadCompanyTimeline } from "@/core/research/timeline-load";
import { runValuation } from "@/core/valuation/inputs";
import { companyHref, fitHref, sellHref } from "@/lib/company-links";
import { shortDate } from "@/lib/ui/dates";
import { BackLink, Empty, Halves, LinkRow, List, PriceScale, Row, Section } from "@/lib/ui/kit";
import { opening, priceWords } from "../services/company-overview";
import { loadProposedScores } from "@/core/research/proposed-scores";

type Db = ReturnType<typeof getDb>;

/** A close older than this is not shown as today's price. */
const PRICE_DAYS = 14;
const NEWS_SHOWN = 4;
const DATES_SHOWN = 3;
/** A longer name is set smaller on a phone, where the price beside it leaves room for about 14 letters a line. */
const LONG_NAME = 20;

async function recentCloses(db: Db, securityId: string, today: PlainDate) {
  const closes = await pricesRepository(db).closesBetween([securityId], addDays(today, -PRICE_DAYS), today);
  return [...closes].sort((a, b) => a.date.localeCompare(b.date));
}

/** How many shares ollie owns across every account. */
function unitsOwned(snapshot: PortfolioSnapshot, securityId: string): Decimal {
  return snapshot.accounts.flatMap((a) => a.valuation?.holdings ?? []).reduce((sum, h) => (h.securityId === securityId ? sum.plus(h.quantity) : sum), toDecimal(0));
}

/** What the written reasons are for: owning the company, or watching one ollie does not own. */
export async function reasonsTitle(db: Db, userId: string, securityId: string, today: PlainDate): Promise<string> {
  return unitsOwned(await portfolioSnapshot(db, userId, today), securityId).greaterThan(0) ? "Your reasons for owning it" : "Your reasons for watching it";
}

/** Which company, what one share costs and how many ollie owns. */
export async function CompanyHeader({
  db,
  userId,
  security,
  name,
  today,
}: {
  db: Db;
  userId: string;
  security: { id: string; ticker: string; exchangeCode: string };
  name: string;
  today: PlainDate;
}) {
  const [closes, snapshot, sectors] = await Promise.all([recentCloses(db, security.id, today), portfolioSnapshot(db, userId, today), sectorsRepository(db, userId).forSecurities([security.id])]);
  const sector = sectors.get(security.id);
  const whatIf = fitHref(security.exchangeCode, security.ticker);
  const last = closes.at(-1);
  // The close a week before the last one, or the nearest earlier one.
  const weekAgo = last && closes.findLast((c) => c.date <= addDays(last.date, -7) && c.currency === last.currency);
  const units = unitsOwned(snapshot, security.id);
  const move = last && weekAgo ? priceChange(weekAgo.close, last.close).fraction : null;
  return (
    <header>
      <BackLink href="/research" label="Companies" />
      <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className={`${name.length > LONG_NAME ? "text-[1.375rem]" : "text-[1.6875rem]"} leading-tight font-bold tracking-tight sm:text-[1.6875rem]`}>
          <CompanyGlide id={security.id} part="name" text={name} />
        </h1>
        <p className="mt-1 text-[0.9375rem] text-muted">
          {security.exchangeCode}: {security.ticker}
          {sector && ` · ${sector}`}
          {!units.isZero() && <span className="block">You own {groupDigits(units, units.decimalPlaces())} shares</span>}
        </p>
        {whatIf && (
          <Link href={whatIf} className="tap text-[0.9375rem] font-semibold text-accent">
            What if I buy this?
          </Link>
        )}
        {units.greaterThan(0) && (
          <Link href={sellHref(security.exchangeCode, security.ticker)} className="tap ml-4 text-[0.9375rem] font-semibold text-accent">
            What if I sell this?
          </Link>
        )}
      </div>
      {last && (
        <p className="shrink-0 text-right tabular-nums">
          <span className="figure-lg block text-xl font-bold">
            <CompanyGlide id={security.id} part="price" text={priceText(last.close, last.currency)} className="figure" />
          </span>
          {move && <span className={`block text-sm font-medium ${move.isNegative() ? "text-negative" : move.isZero() ? "text-muted" : "text-positive"}`}>{signedPercent(move)} in a week</span>}
          <span className="block text-sm text-muted">{shortDate(last.date, today)} close</span>
        </p>
      )}
      </div>
    </header>
  );
}

/** The first thing ollie sees about a company: is the price right, what is it, what happened, and why own it. */
export async function CompanyOverview({
  db,
  userId,
  securityId,
  code,
  today,
  published,
  draft,
  thesis,
  thesisProposed,
}: {
  db: Db;
  userId: string;
  securityId: string;
  /** Exchange and ticker, such as "ASX:CMM". */
  code: string;
  today: PlainDate;
  published: ReportListItem["versions"][number] | null;
  draft: ReportListItem["versions"][number] | null;
  thesis: { statement: string; health: string | null } | null;
  thesisProposed: boolean;
}) {
  const runs = scoreRunsRepository(db, userId);
  const [drafts, valuations, bearCases, accounts, followed, quality, opportunity, timeline, proposed, reasons, dates, promises] = await Promise.all([
    scoreDraftsRepository(db, userId).pending(securityId),
    valuationDraftsRepository(db, userId).pending(securityId),
    bearCasesRepository(db, userId).drafts(),
    statementDraftsRepository(db, userId).pending(),
    followedSecurityIds(db, userId),
    runs.history(securityId, "quality", 1),
    runs.history(securityId, "opportunity", 1),
    loadCompanyTimeline(db, userId, securityId, today),
    loadProposedScores(db, userId, securityId, today),
    reasonsTitle(db, userId, securityId, today),
    loadCalendar(db, userId, today, today, addDays(today, 365), { securityIds: [securityId] }),
    credibilityRepository(db, userId).scores([securityId], today),
  ]);
  const kept = keptText(promises.get(securityId));
  // Orion's own scores, valuations and reports are on their own tabs; this is what happened outside.
  const news = timeline.items.filter((i) => (HAPPENED.has(i.kind) || i.kind === "mention") && !i.routine);
  const scores = [
    ["Quality", quality[0], proposed.runs.quality],
    ["Opportunity", opportunity[0], proposed.runs.opportunity],
  ] as const;

  const prepared = [accounts.some((a) => `${a.exchange}:${a.code}` === code) && "accounts", draft && "a report", valuations.length > 0 && "a valuation", bearCases.has(securityId) && "the case against it", drafts.length > 0 && (drafts.length === 1 ? "a score" : `${drafts.length} scores`)].filter((x) => typeof x === "string");

  return (
    <Halves flush>
      <>
      {(prepared.length > 0 || thesisProposed) && (
        <Section title="Waiting for you">
          <List label="Waiting for you">
            {prepared.length > 0 && <LinkRow href={`/research/waiting#company-${securityId}`} title="Check what Claude prepared" detail={`${upperFirst(new Intl.ListFormat("en-GB").format(prepared))}. Nothing counts until you accept it`} />}
            {thesisProposed && <LinkRow href={companyHref(securityId, "thesis")} title={reasons.replace("Your", "Check your")} detail="Claude drafted them for you to approve" />}
          </List>
        </Section>
      )}

      <PriceRight db={db} userId={userId} securityId={securityId} today={today} />

      <Section title="In short">
        {published ? (
          <div className="card p-4 text-[0.9375rem]">
            <p>{opening(published.summary)}</p>
            <Link href={`/research/${published.id}`} className="mt-1 -mb-2.5 inline-flex min-h-11 items-center font-semibold text-accent">
              Read the full report
            </Link>
          </div>
        ) : draft ? (
          <div className="card p-4 text-[0.9375rem]">
            <p className="mb-1.5 text-sm text-muted">Draft report. It counts once you accept it.</p>
            <p>{opening(draft.summary)}</p>
            <Link href={`/research/${draft.id}`} className="mt-1 -mb-2.5 inline-flex min-h-11 items-center font-semibold text-accent">
              Read the full report
            </Link>
          </div>
        ) : (
          <Empty>No accepted research on this company yet. Ask Claude to research it, and the report arrives here for you to check.</Empty>
        )}
        {(kept || scores.some(([, run, asked]) => run || asked)) && (
          <div className="mt-3">
            <List label="Scores and record">
              {scores.map(
                ([label, saved, asked]) => {
                  const run = saved ?? asked;
                  return run && (
                    <LinkRow
                      key={label}
                      href={companyHref(securityId, run.total ? "scores" : "evidence-gaps")}
                      title={label}
                      detail={run.total ? `${label === "Quality" ? "How good the business is" : run.verdict ? verdictTitle(run.verdict) : "Whether now is a good time to buy"}${saved ? "" : ". A draft: it counts once you accept it"}` : "Not enough evidence for a score yet. See what's missing"}
                      right={run.total ? `${shownScore(run)!.toFixed(0)} of 100` : undefined}
                    />
                  );
                },
              )}
              {kept && <LinkRow href={companyHref(securityId, "credibility")} title="Does management keep its word?" detail={kept} />}
            </List>
          </div>
        )}
      </Section>

      </>
      <>
      {!followed.has(securityId) && <WatchCompany db={db} userId={userId} securityId={securityId} />}
      {dates.length > 0 && (
        <Section title="Coming up">
          <List label="Coming up">
            {dates.slice(0, DATES_SHOWN).map((d) => (
              <Row key={d.id} title={dateTitle(d)} detail={`${shortDate(d.eventDate, today)}, ${dateStanding(today, d)}`} />
            ))}
          </List>
        </Section>
      )}
      {/* Nothing is recorded for a company Orion does not check yet, and the section above says so. */}
      {(followed.has(securityId) || news.length > 0) && (
      <Section
        title="Latest news"
        action={
          news.length > NEWS_SHOWN && (
            <Link href={companyHref(securityId, "what-changed")} className="tap font-semibold text-accent">
              See all
            </Link>
          )
        }
      >
        {news.length === 0 ? (
          <Empty>Nothing recorded yet. Orion checks for announcements and big price moves every day.</Empty>
        ) : (
          <List label="Latest news">
            {news.slice(0, NEWS_SHOWN).map((i) => (
              <Row
                key={i.id}
                title={
                  i.url ? (
                    <a href={i.url} target="_blank" rel="noreferrer" className="hover:underline">
                      {i.title}
                    </a>
                  ) : (
                    i.title
                  )
                }
                detail={`${shortDate(i.date, today)} · ${i.source}`}
              />
            ))}
          </List>
        )}
      </Section>
      )}

      {/* A company ollie neither owns nor watches has nothing to give reasons for yet. My notes takes them at any time. */}
      {(followed.has(securityId) || thesis || thesisProposed) && (
      <Section title={reasons}>
        {thesis ? (
          <div className="card p-4 text-[0.9375rem]">
            {thesis.health === "broken" && <p className="mb-1 font-semibold text-negative">One of these has stopped being true.</p>}
            {thesis.health === "watch" && <p className="mb-1 font-semibold text-foreground">One of these needs watching.</p>}
            <p className="line-clamp-4 whitespace-pre-wrap">{thesis.statement}</p>
            <Link href={companyHref(securityId, "thesis")} className="mt-1 -mb-2.5 inline-flex min-h-11 items-center font-semibold text-accent">
              See or change them
            </Link>
          </div>
        ) : (
          <Empty
            action={
              <Link href={companyHref(securityId, "thesis")} className="btn-primary">
                {thesisProposed ? "Check the draft" : "Write my reasons"}
              </Link>
            }
          >
            You haven&apos;t saved these yet. Once you do, Orion can warn you when one stops being true.
          </Empty>
        )}
      </Section>
      )}
      </>
    </Halves>
  );
}

function upperFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** What a drafted valuation says, in the shape of a saved one; null when it no longer works out. */
function draftValue(draft: ValuationDraft): Pick<LatestIntrinsicValue, "currency" | "low" | "valuePerShare" | "high"> | null {
  try {
    const { bear, base, bull } = runValuation(draft.inputs).scenarios;
    return { currency: draft.inputs.currency, low: toDecimal(bear.valuePerShare), valuePerShare: toDecimal(base.valuePerShare), high: toDecimal(bull.valuePerShare) };
  } catch (error) {
    if (error instanceof ValuationError) return null;
    throw error;
  }
}

/** The price against what the company is worth, from the saved valuation or else the draft. */
export async function PriceRight({ db, userId, securityId, today, title = "Is the price right?" }: { db: Db; userId: string; securityId: string; today: PlainDate; title?: string }) {
  const valuations = valuationsRepository(db, userId);
  const [closes, values, expected, policy, [draft], returns] = await Promise.all([
    recentCloses(db, securityId, today),
    valuations.latestIntrinsicValues([securityId]),
    valuations.latestExpectedReturns([securityId]),
    investmentPolicyRepository(db, userId).effective(),
    valuationDraftsRepository(db, userId).pending(securityId),
    expectedReturnsNow(db, userId, [securityId], today),
  ]);
  const last = closes.at(-1);
  const saved = values.get(securityId);
  const value = saved ?? (draft && draftValue(draft));
  const worth = expected.get(securityId);
  const buy = worth ? buyBelowFromExpected(worth, policy.requiredReturnPercent) : null;
  const expects = saved ? returns.get(securityId)?.expectedReturn : null;
  const href = `/valuation?security=${securityId}${!saved && draft ? `&draft=${draft.id}` : ""}`;

  if (!value) {
    return (
      <Section title={title}>
        <Empty
          action={
            <Link href={href} className="tap font-semibold text-accent">
              Value this company
            </Link>
          }
        >
          Orion can&apos;t say yet: there is no valuation of this company.
        </Empty>
      </Section>
    );
  }
  const cases = { low: value.low, base: value.valuePerShare, high: value.high };
  const buyBelow = buy && buy.currency === value.currency && buy.price.isPositive() ? buy.price : null;
  // Without a recent close, such as for a London company (D-166), the price the valuation was made at still says something.
  const valued = last ? null : saved ? (worth?.price ? { price: worth.price, on: worth.priceDate } : null) : draft?.inputs.price ? { price: toDecimal(draft.inputs.price), on: draft.inputs.priceDate ? plainDate(draft.inputs.priceDate) : null } : null;
  const price = last && last.currency === value.currency ? last.close : (valued?.price ?? null);
  const marks = price && priceScale(price, cases, buyBelow);
  const figures: readonly (readonly [string, Decimal | null])[] = [
    ["If it goes badly", cases.low],
    ["Buy below", buyBelow],
    ["Most likely", cases.base],
    ["If it goes well", cases.high],
  ];
  return (
    <Section title={title}>
      <div className="card p-4 text-[0.9375rem]">
        <p className="font-semibold">{price ? priceWords(price, cases, buyBelow) : last ? "The price and the valuation are in different currencies, so they can't be compared." : "No recent price to compare with."}</p>
        {valued && (
          <p className="mt-1 text-sm text-muted">
            At {priceText(valued.price, value.currency)}{valued.on && ` on ${shortDate(valued.on, today)}`}, the price it was valued at. Orion has no newer one.
          </p>
        )}
        {marks && (
          <div className="mt-5 mb-1">
            <PriceScale marks={marks} />
          </div>
        )}
        <dl className={`mt-4 grid ${buyBelow ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"} gap-x-3 gap-y-3 tabular-nums`}>
          {figures.map(
            ([label, amount]) =>
              amount && (
                <div key={label}>
                  <dt className="text-sm text-muted">{label}</dt>
                  <dd className="font-semibold">{priceText(amount, value.currency)}</dd>
                </div>
              ),
          )}
        </dl>
        {price && expects && <p className="mt-3">{expectsText(expects, policy.requiredReturnPercent, policy.versionNumber === 0)}.</p>}
        {buyBelow?.greaterThan(cases.base) && <p className="mt-3 text-sm text-muted">The buy price is above the most likely value because it also counts what you would make if it goes well.</p>}
        {cases.low.isNegative() && <p className="mt-3 text-sm text-muted">Below zero means it would owe more than the business is worth, so the shares could end up worth nothing.</p>}
        <Link href={href} className="mt-1 -mb-2.5 inline-flex min-h-11 items-center font-semibold text-accent">
          {saved ? `Valued on ${shortDate(saved.asOf, today)}. See how` : "A draft valuation. Check it and make it yours"}
        </Link>
      </div>
    </Section>
  );
}
