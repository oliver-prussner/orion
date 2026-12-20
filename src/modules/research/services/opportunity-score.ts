import type { PortfolioDatabase } from "@/core/portfolio";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { journalRepository } from "@/core/db/repositories/journal";
import { pricesRepository } from "@/core/db/repositories/prices";
import { scoreRunsRepository, type ScoreRun } from "@/core/db/repositories/score-runs";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import {
  addDays,
  computeScore,
  mergeStatements,
  OPPORTUNITY_V1,
  opportunityVerdict,
  plainDate,
  type OpportunityVerdict,
  type PlainDate,
  type ScoreInputs,
  type ScoreResult,
  type SubFactorInput,
} from "@/core/finance";
import { returnAdjustment } from "@/core/predictions";
import { loadTrackRecord } from "@/core/predictions/load-track-record";
import { DEFAULT_BEAR_CASE_MAX_AGE_DAYS } from "@/core/research/buy-checks";
import { MOVING_AVERAGE_DAYS, OPPORTUNITY_MEASURED_KEYS, opportunityFacts, type OpportunityFacts } from "@/core/research/opportunity-inputs";
import { brokenSummary, currentThesisStates } from "@/core/theses/current";
import { companyHistory, marketImpliedExpectations, priceNow } from "@/core/valuation/market-implied";
import { addFormInputs, describeTemplate, type Judgement, type ManualMetric, type TemplateDescription } from "./quality-score";

/**
 * The opportunity score (D-041): measured sub-factors from Orion's records
 * (opportunityFacts), the rest from ollie's form, then the hard rules
 * (opportunityVerdict) using the latest quality score, the bear case, the
 * thesis and the portfolio-fit judgement.
 */

export const OPPORTUNITY_TEMPLATE = OPPORTUNITY_V1;

export function describeOpportunityTemplate(): TemplateDescription {
  return describeTemplate(OPPORTUNITY_V1, (key) => (OPPORTUNITY_MEASURED_KEYS.has(key) ? "worked out by Orion from your valuation, prices and track record" : null));
}

export interface OpportunityGatesInput {
  readonly hasBearCase: boolean;
  readonly killCriterionBroken: boolean;
  /** The latest quality score, if any. */
  readonly quality: ScoreRun | null;
}

export interface OpportunityScore {
  readonly result: ScoreResult;
  readonly inputs: ScoreInputs;
  readonly verdict: OpportunityVerdict;
  readonly gaps: Readonly<Record<string, string>>;
}

/** The verdict reads only a quality score's total and grade; a stored run carries both. */
function qualityResult(run: ScoreRun | null): ScoreResult | null {
  if (!run) return null;
  return { ...run, asOf: plainDate(run.asOf), pillars: [], missing: run.missing };
}

/** "Breaks a policy limit", the lowest portfolio-fit level, counts as a policy breach in the hard rules. */
const POLICY_BREACH_SCORE = 0;

export function buildOpportunityScore(args: {
  facts: OpportunityFacts;
  judgements: Readonly<Record<string, Judgement>>;
  metrics: Readonly<Record<string, ManualMetric>>;
  gates: OpportunityGatesInput;
  today: PlainDate;
}): OpportunityScore {
  const { facts, judgements, metrics, gates, today } = args;
  const inputs: Record<string, SubFactorInput> = { ...facts.inputs };
  addFormInputs(OPPORTUNITY_V1, inputs, judgements, metrics, today, "is worked out by Orion from your valuation and prices");
  const result = computeScore(OPPORTUNITY_V1, inputs, today);
  const verdict = opportunityVerdict(result, qualityResult(gates.quality), {
    belowRequiredReturn: facts.belowRequiredReturn,
    hasBearCase: gates.hasBearCase,
    killCriterionBroken: gates.killCriterionBroken,
    policyBreach: judgements.portfolio_fit?.score === POLICY_BREACH_SCORE,
    qualityGrade: gates.quality?.grade ?? null,
  });
  return { result, inputs, verdict, gaps: facts.gaps };
}

/** Calendar days of closes to read for a 200-trading-day average (with holidays to spare). */
const CLOSE_WINDOW_DAYS = 320;

/** Loads everything the measured half and the hard rules need for one security. */
export async function loadOpportunityFacts(db: PortfolioDatabase, userId: string, securityId: string, today: PlainDate): Promise<{ facts: OpportunityFacts; gates: OpportunityGatesInput }> {
  const prices = pricesRepository(db);
  const [[latest], policy, closes, latestCloses, trackRecord, sectors, bearCase, theses, quality, statements] = await Promise.all([
    valuationsRepository(db, userId).listVersions(securityId),
    investmentPolicyRepository(db, userId).effective(),
    prices.closesBetween([securityId], addDays(today, -CLOSE_WINDOW_DAYS), today),
    prices.latestCloses([securityId], today),
    loadTrackRecord(db, userId),
    sectorsRepository(db, userId).forSecurities([securityId]),
    bearCasesRepository(db, userId).latestPublished(securityId),
    currentThesisStates({ journal: journalRepository(db, userId), checks: thesisChecksRepository(db, userId) }, [securityId]),
    scoreRunsRepository(db, userId).history(securityId, "quality", 1),
    financialStatementsRepository(db).listForSecurity(securityId, { periodLength: "annual" }),
  ]);
  const close = latestCloses.get(securityId) ?? null;
  const latestClose = close ? { date: close.date, close: close.close, currency: close.currency } : null;
  const now = latest ? priceNow({ currency: latest.currency, asOf: latest.asOf, price: latest.outputs.price }, latestClose) : null;
  const marketImplied = latest?.method === "dcf" && now ? marketImpliedExpectations(latest.inputs, now.price, now.date, companyHistory(mergeStatements(statements))) : null;
  const facts = opportunityFacts({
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
    latestClose,
    marketImplied,
    closes: closes.filter((c) => !latest || c.currency === latest.currency).slice(-MOVING_AVERAGE_DAYS * 2),
    requiredReturnPercent: policy?.requiredReturnPercent ?? null,
    adjustment: latest ? returnAdjustment(trackRecord, latest.method, sectors.get(securityId) ?? null) : null,
  });
  const maxAge = policy?.bearCaseMaxAgeDays ?? DEFAULT_BEAR_CASE_MAX_AGE_DAYS;
  const thesis = theses.get(securityId);
  return {
    facts,
    gates: {
      hasBearCase: bearCase !== null && addDays(plainDate(bearCase.asOf), maxAge) >= today,
      killCriterionBroken: thesis ? brokenSummary(thesis.state).length > 0 : false,
      quality: quality[0] ?? null,
    },
  };
}
