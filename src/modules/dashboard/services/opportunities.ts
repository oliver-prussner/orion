import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { pricesRepository } from "@/core/db/repositories/prices";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { addDays, type ConfidenceGrade, type Decimal, type PlainDate, type StoredVerdict } from "@/core/finance";
import type { PortfolioDatabase } from "@/core/portfolio";
import { pillarLine, priceRisk, rankOpportunities, type OpportunityRanking, type PriceRisk } from "@/core/research/opportunity-ranking";

type Database = PortfolioDatabase;

/**
 * The opportunity card on the dashboard (intelligence design Phase 1, D-041):
 * the top companies by opportunity score, each with its quality score, risk,
 * confidence, the reasons behind the score, the bear case and what would
 * prove the idea wrong. Every part says plainly when it is missing.
 */

export interface BearCaseSummary {
  readonly summary: string;
  readonly verdict: "strong" | "moderate" | "weak" | "insufficient_evidence";
  readonly versionNumber: number;
}

export interface BearValue {
  readonly bearValue: Decimal;
  readonly currency: string;
  readonly versionNumber: number;
}

export interface OpportunityCardInputs {
  readonly ranking: OpportunityRanking;
  readonly securities: ReadonlyMap<string, { ticker: string; name: string }>;
  /** Latest published bear case per security. */
  readonly bearCases: ReadonlyMap<string, BearCaseSummary>;
  /** Bear-case value per share from the latest valuation version. */
  readonly bearValues: ReadonlyMap<string, BearValue>;
  /** "What would invalidate it" from the latest idea card, when answered. */
  readonly invalidation: ReadonlyMap<string, string>;
  /** Kill criteria of the current thesis's pillars. */
  readonly killCriteria: ReadonlyMap<string, readonly string[]>;
  readonly risk: ReadonlyMap<string, PriceRisk | null>;
}

export interface OpportunityCard {
  securityId: string;
  ticker: string;
  name: string;
  score: Decimal;
  capped: boolean;
  action: StoredVerdict["action"] | null;
  range: { low: Decimal; high: Decimal };
  confidence: ConfidenceGrade;
  asOf: string;
  quality: { total: Decimal | null; grade: ConfidenceGrade; asOf: string } | null;
  risk: PriceRisk | null;
  /** Hard-rule sentences, then the strongest and weakest pillars. */
  reasons: string[];
  bearCase: BearCaseSummary | null;
  bearValue: BearValue | null;
  /** What would prove the idea wrong: the idea card's answer, then thesis kill criteria. */
  provenWrong: string[];
}

export interface OpportunityCards {
  cards: OpportunityCard[];
  /** How many ranked companies were left out by the limit. */
  more: number;
  notEnoughEvidence: { securityId: string; ticker: string; asOf: string }[];
}

export const OPPORTUNITY_CARD_LIMIT = 10;

const nameOf = (securities: OpportunityCardInputs["securities"], id: string) => securities.get(id) ?? { ticker: "Unknown", name: "Not in the security master" };

export function opportunityCards(inputs: OpportunityCardInputs, limit = OPPORTUNITY_CARD_LIMIT): OpportunityCards {
  const top = inputs.ranking.ranked.slice(0, limit);
  const cards = top.map((r): OpportunityCard => {
    const { ticker, name } = nameOf(inputs.securities, r.securityId);
    const reasons = [...r.reasons];
    if (!r.rulesApplied) reasons.push("Scored before the hard rules existed: no caps were checked.");
    reasons.push(pillarLine(r.opportunity));
    const invalidation = inputs.invalidation.get(r.securityId);
    return {
      securityId: r.securityId,
      ticker,
      name,
      score: r.score,
      capped: r.capped,
      action: r.action,
      range: { low: r.opportunity.low, high: r.opportunity.high },
      confidence: r.opportunity.grade,
      asOf: r.opportunity.asOf,
      quality: r.quality ? { total: r.quality.total, grade: r.quality.grade, asOf: r.quality.asOf } : null,
      risk: inputs.risk.get(r.securityId) ?? null,
      reasons,
      bearCase: inputs.bearCases.get(r.securityId) ?? null,
      bearValue: inputs.bearValues.get(r.securityId) ?? null,
      provenWrong: [...(invalidation ? [invalidation] : []), ...(inputs.killCriteria.get(r.securityId) ?? [])],
    };
  });
  return {
    cards,
    more: Math.max(0, inputs.ranking.ranked.length - top.length),
    notEnoughEvidence: inputs.ranking.notEnoughEvidence.map((n) => ({ securityId: n.securityId, ticker: nameOf(inputs.securities, n.securityId).ticker, asOf: n.opportunity.asOf })),
  };
}

/** Plain words for the price-risk rating. */
export function riskWords(risk: PriceRisk): string {
  const words = { 1: "very low", 2: "low", 3: "medium", 4: "high", 5: "very high" } as const;
  return `${risk.rating.rating}/5 (${words[risk.rating.rating]}) from price swings and the largest fall since ${risk.from}`;
}

/** Reads everything the opportunity card needs for one user. */
export async function loadOpportunityCards(
  db: Database,
  userId: string,
  asOf: PlainDate,
  killCriteria: ReadonlyMap<string, readonly string[]>,
  limit = OPPORTUNITY_CARD_LIMIT,
): Promise<OpportunityCards> {
  const ranking = rankOpportunities(await scoreRunsRepository(db, userId).latestAll());
  const top = ranking.ranked.slice(0, limit).map((r) => r.securityId);
  const ids = [...top, ...ranking.notEnoughEvidence.map((n) => n.securityId)];
  const bears = bearCasesRepository(db, userId);
  const [securities, cards, values, closes, published] = await Promise.all([
    securityMasterRepository(db).findByIds(ids),
    ideasRepository(db, userId).latestCards(top),
    valuationsRepository(db, userId).latestBearValues(),
    pricesRepository(db).closesBetween(top, addDays(asOf, -365), asOf),
    Promise.all(top.map(async (id) => [id, await bears.latestPublished(id)] as const)),
  ]);
  const invalidation = new Map<string, string>();
  for (const [id, card] of cards) {
    const answer = card.answers.invalidation;
    if (answer.status === "answered") invalidation.set(id, answer.text);
  }
  const risk = new Map<string, PriceRisk | null>();
  for (const id of top) {
    const own = closes.filter((c) => c.securityId === id);
    const currencies = new Set(own.map((c) => c.currency));
    risk.set(id, currencies.size === 1 ? priceRisk(own) : null);
  }
  const bearCases = new Map<string, BearCaseSummary>();
  for (const [id, row] of published) if (row) bearCases.set(id, { summary: row.summary, verdict: row.verdict, versionNumber: row.versionNumber });
  const bearValues = new Map<string, BearValue>();
  for (const [id, v] of values) bearValues.set(id, { bearValue: v.bearValue, currency: v.currency, versionNumber: v.versionNumber });
  return opportunityCards({ ranking, securities, bearCases, bearValues, invalidation, killCriteria, risk }, limit);
}
