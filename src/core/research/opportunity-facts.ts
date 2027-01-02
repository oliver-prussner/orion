import { cache } from "react";
import type { PortfolioDatabase } from "@/core/portfolio";
import { portfolioSnapshot } from "@/core/portfolio/snapshot";
import { fxLookupFromRates } from "@/core/portfolio/lookups";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { eventsRepository } from "@/core/db/repositories/events";
import { evidenceChecksRepository } from "@/core/db/repositories/evidence-checks";
import { financialStatementsRepository, type StoredFinancialStatement } from "@/core/db/repositories/financial-statements";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { journalRepository } from "@/core/db/repositories/journal";
import { newsChecksRepository } from "@/core/db/repositories/news-checks";
import { pricesRepository, type StoredClose } from "@/core/db/repositories/prices";
import { researchRepository } from "@/core/db/repositories/research";
import { scoreRunsRepository, type ScoreRun } from "@/core/db/repositories/score-runs";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { valuationsRepository, type ValuationVersion } from "@/core/db/repositories/valuations";
import { addDays, currency, dateInTimeZone, mergeStatements, opportunityVerdict, plainDate, toDecimal, type OpportunityVerdict, type Decimal, type DecimalInput, type PlainDate, type ScoreInputs, type ScoreResult } from "@/core/finance";
import { returnAdjustment } from "@/core/predictions";
import { loadTrackRecord } from "@/core/predictions/load-track-record";
import { companyStatements } from "@/core/statements/figures";
import { brokenSummary, currentThesisStates, type CurrentThesis } from "@/core/theses/current";
import { companyHistory, impliedGrowthReader, priceNow } from "@/core/valuation/market-implied";
import { DEFAULT_BEAR_CASE_MAX_AGE_DAYS } from "./buy-checks";
import { MOVING_AVERAGE_DAYS, opportunityFacts, type ClaimsRead, type OpportunityFacts, type OpportunityFactsInput, type TradingRead } from "./opportunity-inputs";
import { newsLikeFall, unexplainedJump } from "./news-like-fall";
import { newsSince } from "./staleness";

/**
 * What the opportunity score (D-041) reads from Orion's records: the measured
 * sub-factors and the hard rules' gates. Shared by the score form and the daily
 * refresh (D-073), so both score a company the same way.
 */

export interface OpportunityGatesInput {
  readonly hasBearCase: boolean;
  readonly killCriterionBroken: boolean;
  /** The latest quality score, if any; a proposed one before it is saved. */
  readonly quality: ScoreRun | ScoreResult | null;
  /** Results or a big announcement after the valuation the score reads (D-115). */
  readonly newsSinceValuation: string | null;
  /** The price date, when it is older than PRICE_TOO_OLD_DAYS (D-118). */
  readonly oldPriceFrom: string | null;
}

/** The verdict reads only a quality score's total and grade; a stored run carries both. */
function qualityResult(run: ScoreRun | ScoreResult | null): ScoreResult | null {
  if (!run) return null;
  return { ...run, asOf: plainDate(run.asOf), pillars: [], missing: run.missing };
}

/** "Breaks a policy limit", the lowest portfolio-fit level, counts as a policy breach in the hard rules. */
const POLICY_BREACH_SCORE = 0;

/**
 * Whether the quality score judges governance at 0 of 10, its lowest level, "Serious red flags" (D-186).
 * The sub-factor is called "governance" in every quality template except the explorer one, which has none.
 * One never judged counts as 5, so it is no flag.
 */
export function hasSeriousRedFlags(quality: { readonly pillars: readonly { readonly subFactors: readonly { readonly key: string; readonly score: DecimalInput }[] }[] } | null): boolean {
  const governance = quality?.pillars.flatMap((p) => p.subFactors).find((f) => f.key === "governance");
  return governance !== undefined && toDecimal(governance.score).isZero();
}

/** The hard rules applied to a computed opportunity score; portfolio fit is read from the score's own inputs. */
export function verdictFor(result: ScoreResult, inputs: ScoreInputs, facts: OpportunityFacts, gates: OpportunityGatesInput): OpportunityVerdict {
  const fit = inputs.portfolio_fit;
  return opportunityVerdict(result, qualityResult(gates.quality), {
    belowRequiredReturn: facts.belowRequiredReturn,
    hasBearCase: gates.hasBearCase,
    killCriterionBroken: gates.killCriterionBroken,
    policyBreach: fit?.kind === "rubric" && fit.score === POLICY_BREACH_SCORE,
    seriousRedFlags: hasSeriousRedFlags(gates.quality),
    qualityGrade: gates.quality?.grade ?? null,
    newsSinceValuation: gates.newsSinceValuation,
    oldPriceFrom: gates.oldPriceFrom,
  });
}

/** Drafts read as if ollie had accepted them, to say what a company would score (D-096). A saved record is used where a draft is absent. */
export interface ProposedEvidence {
  readonly researchVersionId: string | null;
  readonly valuation: Pick<Extract<ValuationVersion, { method: "dcf" }>, "method" | "versionNumber" | "asOf" | "currency" | "inputs" | "outputs"> | null;
  readonly bearCase: { readonly asOf: string } | null;
  readonly quality: ScoreResult | null;
  /** Annual accounts with the waiting copies in them. */
  readonly statements: readonly StoredFinancialStatement[];
}

/** Calendar days of closes to read for a 200-trading-day average (with holidays to spare). */
const CLOSE_WINDOW_DAYS = 320;
/** Prices take turns (D-117), so a few days old is normal. Past this the price has stopped coming in, or never came. */
const PRICE_TOO_OLD_DAYS = 14;

export interface OpportunityReading {
  readonly facts: OpportunityFacts;
  readonly gates: OpportunityGatesInput;
  /** The price the facts are measured at and its currency; null without a valuation that has a price. */
  readonly at: { readonly price: Decimal; readonly date: PlainDate; readonly currency: string } | null;
  /** The same facts as if the share price were `price`, everything else unchanged ("what if it fell to X"). */
  readonly factsAt: (price: Decimal) => OpportunityFacts;
}

/** How much of each company's latest published research was held against its sources; a company without published research is absent. */
async function readClaims(db: PortfolioDatabase, userId: string, companies: readonly CompanyToRead[], today: PlainDate): Promise<Map<string, ClaimsRead>> {
  const research = researchRepository(db, userId);
  const statuses = await research.statusBySecurity(companies.map((c) => c.securityId), today);
  const read = companies.flatMap(({ securityId, proposed }) => {
    const status = statuses.get(securityId);
    const published = status?.status === "published" || status?.status === "review_due" ? { versionId: status.versionId, on: dateInTimeZone(status.publishedAt, "Australia/Sydney") } : null;
    const version = proposed?.researchVersionId ? { versionId: proposed.researchVersionId, on: today } : published;
    return version ? [{ securityId, ...version }] : [];
  });
  const claimsOf = await research.sourcedClaimIds(read.map((r) => r.versionId));
  const all = [...new Set([...claimsOf.values()].flat())];
  const checks = evidenceChecksRepository(db, userId);
  const [reviews, earlier] = await Promise.all([checks.latestClaimReviews(all), checks.latestClaimChecks(all)]);
  const out = new Map<string, ClaimsRead>();
  for (const { securityId, versionId, on } of read) {
    const ids = claimsOf.get(versionId) ?? [];
    let confirmed = 0;
    let awaiting = 0;
    const days: PlainDate[] = [];
    for (const id of ids) {
      const review = reviews.get(id);
      const check = earlier.get(id);
      if (review) {
        if (review.verdict === "checked") confirmed += 1;
        days.push(dateInTimeZone(review.reviewedAt, "Australia/Sydney"));
      } else if (check) {
        if (check.verdict === "supported") awaiting += 1;
        days.push(plainDate(check.sourceReadOn));
      }
    }
    out.set(securityId, { publishedOn: on, sourced: ids.length, confirmed, awaiting, looked: days.length, lookedOn: days.length > 0 ? days.reduce((a, b) => (a > b ? a : b)) : null });
  }
  return out;
}

/** The most the policy lets ollie hold in one company today, in the share's currency; or why that is not known. */
async function largestPosition(db: PortfolioDatabase, userId: string, today: PlainDate, shareCurrency: string | null, limitPercent: Decimal | null): Promise<TradingRead["position"]> {
  if (!limitPercent) return { gap: "Set a limit for one holding in your investment policy." };
  const to = shareCurrency ? currency(shareCurrency) : null;
  if (!to) return { gap: "No stored price yet." };
  const snapshot = await portfolioSnapshot(db, userId, today);
  const rate = fxLookupFromRates(snapshot.fxRates);
  let total = toDecimal(0);
  for (const { summary } of snapshot.accounts) {
    if (!summary || summary.pricedValue.isZero()) continue;
    const fx = summary.baseCurrency === to ? toDecimal(1) : rate(summary.baseCurrency, to, today);
    if (!fx) return { gap: `No recent exchange rate from ${summary.baseCurrency} to ${to}.` };
    total = total.plus(summary.pricedValue.times(fx));
  }
  if (!total.greaterThan(0)) return { gap: "Orion has no priced holdings to size a position against." };
  return { value: total.times(limitPercent).dividedBy(100), how: `the most your ${limitPercent.toString()}% limit for one holding allows today` };
}

/** Days of closes before a valuation that show the usual trading. */
const USUAL_TRADING_WINDOW_DAYS = 45;

/**
 * News that came out after each valuation, as "2027-02-20: Half year results",
 * or else a fall that traded like news (D-116) or a jump that looks like a split
 * (D-118); companies with none are absent. `closes` is oldest first within each company; read here when not given.
 */
export async function newsAfterValuations(db: PortfolioDatabase, userId: string, valuedOn: ReadonlyMap<string, PlainDate>, today: PlainDate, closes?: readonly StoredClose[]): Promise<Map<string, string>> {
  const ids = [...valuedOn.keys()];
  if (ids.length === 0) return new Map();
  const first = [...valuedOn.values()].reduce((a, b) => (a < b ? a : b));
  const [events, agreed, prices] = await Promise.all([
    eventsRepository(db, userId).between(addDays(first, 1), today, ids),
    newsChecksRepository(db, userId).agreedThrough(ids),
    closes ?? pricesRepository(db).closesBetween(ids, addDays(first, -USUAL_TRADING_WINDOW_DAYS), today),
  ]);
  return new Map(
    ids.flatMap((id) => {
      const valued = valuedOn.get(id)!;
      const through = agreed.get(id) ?? null;
      const days = prices.filter((c) => c.securityId === id);
      // Agreeing that some news changes nothing does not put values per share right after a split.
      const news = newsSince(valued, events.filter((e) => e.securities.some((s) => s.id === id)), through) ?? newsLikeFall(days, through && through > valued ? through : valued) ?? unexplainedJump(days, valued);
      return news ? [[id, `${news.on}: ${news.text}`] as const] : [];
    }),
  );
}

/** Loads everything the measured half and the hard rules need for one security, once per screen. */
export const loadOpportunityFacts = cache((db: PortfolioDatabase, userId: string, securityId: string, today: PlainDate): Promise<OpportunityReading> => readOpportunity(db, userId, securityId, today));

/** One company to read, with drafts to read as if they were saved. */
export interface CompanyToRead {
  readonly securityId: string;
  readonly proposed?: ProposedEvidence;
}

/** The same, reading `proposed` drafts as if they were saved. */
export async function readOpportunity(db: PortfolioDatabase, userId: string, securityId: string, today: PlainDate, proposed?: ProposedEvidence): Promise<OpportunityReading> {
  return (await readOpportunities(db, userId, [{ securityId, proposed }], today)).get(securityId)!;
}

/** Several companies at once. Every record is read once for all of them, so a long list costs about as many reads as one company. */
export async function readOpportunities(db: PortfolioDatabase, userId: string, companies: readonly CompanyToRead[], today: PlainDate): Promise<Map<string, OpportunityReading>> {
  const ids = companies.map((c) => c.securityId);
  if (ids.length === 0) return new Map();
  const prices = pricesRepository(db);
  const [valuations, policy, closes, latestCloses, trackRecord, sectors, bearCases, theses, runs, statements, claims] = await Promise.all([
    valuationsRepository(db, userId).latestOf(ids),
    investmentPolicyRepository(db, userId).effective(),
    prices.closesBetween(ids, addDays(today, -CLOSE_WINDOW_DAYS), today),
    prices.latestCloses(ids, today),
    loadTrackRecord(db, userId),
    sectorsRepository(db, userId).forSecurities(ids),
    bearCasesRepository(db, userId).latestPublishedOf(ids),
    currentThesisStates({ journal: journalRepository(db, userId), checks: thesisChecksRepository(db, userId) }, ids),
    scoreRunsRepository(db, userId).latestBySecurity(ids),
    financialStatementsRepository(db).listForSecurities(companies.flatMap((c) => (c.proposed ? [] : [c.securityId])), { periodLength: "annual" }),
    readClaims(db, userId, companies, today),
  ]);
  const valuedOn = new Map(companies.flatMap(({ securityId, proposed }) => {
    const v = proposed?.valuation ?? valuations.get(securityId);
    return v ? [[securityId, v.asOf] as const] : [];
  }));
  const news = await newsAfterValuations(db, userId, valuedOn, today, closes);
  const closesOf = new Map<string, StoredClose[]>(ids.map((id) => [id, []]));
  for (const c of closes) closesOf.get(c.securityId)?.push(c);
  const positions = new Map<string | null, Promise<TradingRead["position"]>>();
  const positionIn = (code: string | null) => {
    const known = positions.get(code) ?? largestPosition(db, userId, today, code, policy?.maxPositionPercent ?? null);
    positions.set(code, known);
    return known;
  };
  const out = new Map<string, OpportunityReading>();
  for (const { securityId, proposed } of companies) {
    out.set(
      securityId,
      assemble({
        today,
        proposed,
        policy,
        trackRecord,
        saved: valuations.get(securityId),
        closes: closesOf.get(securityId) ?? [],
        close: latestCloses.get(securityId) ?? null,
        sector: sectors.get(securityId) ?? null,
        savedBearCase: bearCases.get(securityId) ?? null,
        thesis: theses.get(securityId),
        quality: runs.get(securityId)?.quality ?? null,
        statements: proposed?.statements ?? statements.get(securityId) ?? [],
        claims: claims.get(securityId) ?? null,
        news: news.get(securityId) ?? null,
        position: await positionIn(latestCloses.get(securityId)?.currency ?? null),
      }),
    );
  }
  return out;
}

interface CompanyRecords {
  readonly today: PlainDate;
  readonly proposed: ProposedEvidence | undefined;
  readonly policy: Awaited<ReturnType<ReturnType<typeof investmentPolicyRepository>["effective"]>>;
  readonly trackRecord: Awaited<ReturnType<typeof loadTrackRecord>>;
  readonly saved: ValuationVersion | undefined;
  readonly closes: readonly StoredClose[];
  readonly close: StoredClose | null;
  readonly sector: string | null;
  readonly savedBearCase: { readonly asOf: string } | null;
  readonly thesis: CurrentThesis | undefined;
  readonly quality: ScoreRun | null;
  readonly statements: readonly StoredFinancialStatement[];
  readonly claims: ClaimsRead | null;
  readonly news: string | null;
  readonly position: TradingRead["position"];
}

/** Puts one company's records together. Reads nothing. */
function assemble({ today, proposed, policy, trackRecord, saved, closes, close, sector, savedBearCase, thesis, quality, statements, claims, news, position }: CompanyRecords): OpportunityReading {
  const latest = proposed?.valuation ?? saved;
  const bearCase = proposed?.bearCase ?? savedBearCase;
  const latestClose = close ? { date: close.date, close: close.close, currency: close.currency } : null;
  const growthAt = latest?.method === "dcf" ? impliedGrowthReader(latest.inputs, companyHistory(mergeStatements(companyStatements(statements)))) : null;
  const priceAt = (close: OpportunityFactsInput["latestClose"]) => (latest ? priceNow({ currency: latest.currency, asOf: latest.asOf, price: latest.outputs.price }, close) : null);
  const factsFor = (close: OpportunityFactsInput["latestClose"]): OpportunityFacts => {
    const now = priceAt(close);
    const marketImplied = growthAt && now ? growthAt(now.price, now.date) : null;
    return opportunityFacts({ ...measured, latestClose: close, marketImplied });
  };
  const measured = {
    valuation: latest
      ? {
          method: latest.method,
          versionNumber: latest.versionNumber,
          asOf: latest.asOf,
          currency: latest.currency,
          bearValue: latest.outputs.scenarios.bear.valuePerShare,
          bullValue: latest.outputs.scenarios.bull.valuePerShare,
          price: latest.outputs.price,
        }
      : null,
    closes: closes.filter((c) => !latest || c.currency === latest.currency).slice(-MOVING_AVERAGE_DAYS * 2),
    requiredReturnPercent: policy?.requiredReturnPercent ?? null,
    claims,
    trading: {
      days: closes.flatMap((c) => (c.volume && c.currency === close?.currency ? [{ date: c.date, close: c.close, volume: c.volume }] : [])),
      currency: close?.currency ?? null,
      position,
    },
    adjustment: latest ? returnAdjustment(trackRecord, latest.method, sector) : null,
  };
  const now = priceAt(latestClose);
  const maxAge = policy?.bearCaseMaxAgeDays ?? DEFAULT_BEAR_CASE_MAX_AGE_DAYS;
  return {
    facts: factsFor(latestClose),
    at: now && latest ? { price: now.price, date: now.date, currency: latest.currency } : null,
    factsAt: (price) => {
      const currency = latest?.currency ?? latestClose?.currency;
      return factsFor(currency ? { date: today, close: price, currency, assumed: true } : null);
    },
    gates: {
      hasBearCase: bearCase !== null && addDays(plainDate(bearCase.asOf), maxAge) >= today,
      killCriterionBroken: thesis ? brokenSummary(thesis.state).length > 0 : false,
      quality: proposed?.quality ?? quality,
      newsSinceValuation: news,
      oldPriceFrom: now && addDays(now.date, PRICE_TOO_OLD_DAYS) < today ? now.date : null,
    },
  };
}
