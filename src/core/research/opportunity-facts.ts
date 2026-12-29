import { cache } from "react";
import type { PortfolioDatabase } from "@/core/portfolio";
import { portfolioSnapshot } from "@/core/portfolio/snapshot";
import { fxLookupFromRates } from "@/core/portfolio/lookups";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { evidenceChecksRepository } from "@/core/db/repositories/evidence-checks";
import { financialStatementsRepository, type StoredFinancialStatement } from "@/core/db/repositories/financial-statements";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { journalRepository } from "@/core/db/repositories/journal";
import { pricesRepository } from "@/core/db/repositories/prices";
import { researchRepository } from "@/core/db/repositories/research";
import { scoreRunsRepository, type ScoreRun } from "@/core/db/repositories/score-runs";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { valuationsRepository, type ValuationVersion } from "@/core/db/repositories/valuations";
import { addDays, currency, dateInTimeZone, mergeStatements, opportunityVerdict, plainDate, toDecimal, type OpportunityVerdict, type Decimal, type PlainDate, type ScoreInputs, type ScoreResult } from "@/core/finance";
import { returnAdjustment } from "@/core/predictions";
import { loadTrackRecord } from "@/core/predictions/load-track-record";
import { companyStatements } from "@/core/statements/figures";
import { brokenSummary, currentThesisStates } from "@/core/theses/current";
import { companyHistory, impliedGrowthReader, priceNow } from "@/core/valuation/market-implied";
import { DEFAULT_BEAR_CASE_MAX_AGE_DAYS } from "./buy-checks";
import { MOVING_AVERAGE_DAYS, opportunityFacts, type ClaimsRead, type OpportunityFacts, type OpportunityFactsInput, type TradingRead } from "./opportunity-inputs";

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
}

/** The verdict reads only a quality score's total and grade; a stored run carries both. */
function qualityResult(run: ScoreRun | ScoreResult | null): ScoreResult | null {
  if (!run) return null;
  return { ...run, asOf: plainDate(run.asOf), pillars: [], missing: run.missing };
}

/** "Breaks a policy limit", the lowest portfolio-fit level, counts as a policy breach in the hard rules. */
const POLICY_BREACH_SCORE = 0;

/** The hard rules applied to a computed opportunity score; portfolio fit is read from the score's own inputs. */
export function verdictFor(result: ScoreResult, inputs: ScoreInputs, facts: OpportunityFacts, gates: OpportunityGatesInput): OpportunityVerdict {
  const fit = inputs.portfolio_fit;
  return opportunityVerdict(result, qualityResult(gates.quality), {
    belowRequiredReturn: facts.belowRequiredReturn,
    hasBearCase: gates.hasBearCase,
    killCriterionBroken: gates.killCriterionBroken,
    policyBreach: fit?.kind === "rubric" && fit.score === POLICY_BREACH_SCORE,
    qualityGrade: gates.quality?.grade ?? null,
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

export interface OpportunityReading {
  readonly facts: OpportunityFacts;
  readonly gates: OpportunityGatesInput;
  /** The price the facts are measured at and its currency; null without a valuation that has a price. */
  readonly at: { readonly price: Decimal; readonly date: PlainDate; readonly currency: string } | null;
  /** The same facts as if the share price were `price`, everything else unchanged ("what if it fell to X"). */
  readonly factsAt: (price: Decimal) => OpportunityFacts;
}

/** How much of the latest published research was held against its sources; null without published research. */
async function readClaims(db: PortfolioDatabase, userId: string, securityId: string, today: PlainDate, proposedVersionId: string | null): Promise<ClaimsRead | null> {
  const research = researchRepository(db, userId);
  const status = (await research.statusBySecurity([securityId], today)).get(securityId);
  const published = status?.status === "published" || status?.status === "review_due" ? { versionId: status.versionId, on: dateInTimeZone(status.publishedAt, "Australia/Sydney") } : null;
  const read = proposedVersionId ? { versionId: proposedVersionId, on: today } : published;
  if (!read) return null;
  const view = await research.getVersion(read.versionId);
  const ids = [...new Set((view?.sections ?? []).flatMap((s) => s.claims).filter((c) => c.source !== null).map((c) => c.id))];
  const checks = evidenceChecksRepository(db, userId);
  const [reviews, earlier] = await Promise.all([checks.latestClaimReviews(ids), checks.latestClaimChecks(ids)]);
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
  return { publishedOn: read.on, sourced: ids.length, confirmed, awaiting, looked: days.length, lookedOn: days.length > 0 ? days.reduce((a, b) => (a > b ? a : b)) : null };
}

/** The most the policy lets ollie hold in one company today, in the share's currency; or why that is not known. */
async function largestPosition(db: PortfolioDatabase, userId: string, today: PlainDate, shareCurrency: string | null, limitPercent: Decimal | null): Promise<TradingRead["position"]> {
  if (!limitPercent) return { gap: "Set a limit for one holding in your investment policy." };
  const snapshot = await portfolioSnapshot(db, userId, today);
  const to = shareCurrency ? currency(shareCurrency) : null;
  if (!to) return { gap: "No stored price yet." };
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

/** Loads everything the measured half and the hard rules need for one security, once per screen. */
export const loadOpportunityFacts = cache((db: PortfolioDatabase, userId: string, securityId: string, today: PlainDate): Promise<OpportunityReading> => readOpportunity(db, userId, securityId, today));

/** The same, reading `proposed` drafts as if they were saved. */
export async function readOpportunity(db: PortfolioDatabase, userId: string, securityId: string, today: PlainDate, proposed?: ProposedEvidence): Promise<OpportunityReading> {
  const prices = pricesRepository(db);
  const [[saved], policy, closes, latestCloses, trackRecord, sectors, savedBearCase, theses, quality, statements, claims] = await Promise.all([
    valuationsRepository(db, userId).listVersions(securityId),
    investmentPolicyRepository(db, userId).effective(),
    prices.closesBetween([securityId], addDays(today, -CLOSE_WINDOW_DAYS), today),
    prices.latestCloses([securityId], today),
    loadTrackRecord(db, userId),
    sectorsRepository(db, userId).forSecurities([securityId]),
    bearCasesRepository(db, userId).latestPublished(securityId),
    currentThesisStates({ journal: journalRepository(db, userId), checks: thesisChecksRepository(db, userId) }, [securityId]),
    scoreRunsRepository(db, userId).history(securityId, "quality", 1),
    proposed ? proposed.statements : financialStatementsRepository(db).listForSecurity(securityId, { periodLength: "annual" }),
    readClaims(db, userId, securityId, today, proposed?.researchVersionId ?? null),
  ]);
  const latest = proposed?.valuation ?? saved;
  const bearCase = proposed?.bearCase ?? savedBearCase;
  const close = latestCloses.get(securityId) ?? null;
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
      position: await largestPosition(db, userId, today, close?.currency ?? null, policy?.maxPositionPercent ?? null),
    },
    adjustment: latest ? returnAdjustment(trackRecord, latest.method, sectors.get(securityId) ?? null) : null,
  };
  const now = priceAt(latestClose);
  const maxAge = policy?.bearCaseMaxAgeDays ?? DEFAULT_BEAR_CASE_MAX_AGE_DAYS;
  const thesis = theses.get(securityId);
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
      quality: proposed?.quality ?? quality[0] ?? null,
    },
  };
}
