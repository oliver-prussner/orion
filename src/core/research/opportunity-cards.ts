import { z } from "zod";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { pricesRepository } from "@/core/db/repositories/prices";
import { scoreRunsRepository, type ScoreRun } from "@/core/db/repositories/score-runs";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import type { LatestExpectedReturn } from "@/core/db/repositories/valuations";
import {
  addDays,
  BUY_BELOW_HORIZON_YEARS,
  buyBelowPrice,
  SCORE_CUTOFF,
  toDecimal,
  type ConfidenceGrade,
  type CurrencyCode,
  type Decimal,
  type PlainDate,
  type PolicyLimits,
  type StoredVerdict,
} from "@/core/finance";
import { portfolioSnapshot, type PortfolioDatabase } from "@/core/portfolio";
import { pillarLine, priceRisk, rankOpportunities, type OpportunityRanking, type PriceRisk } from "./opportunity-ranking";

type Database = PortfolioDatabase;

/**
 * The opportunity card on the dashboard and Orion's weekly picks (intelligence design Phase 1, D-041):
 * the top companies by opportunity score, each with its quality score, risk,
 * confidence, the reasons behind the score, the bear case and what would
 * prove the idea wrong. Every part says plainly when it is missing.
 */

export interface BearCaseSummary {
  readonly summary: string;
  readonly verdict: "strong" | "moderate" | "weak" | "insufficient_evidence";
  readonly versionNumber: number;
  /** The title of its strongest argument: one that would break the idea, or else its first. */
  readonly mainRisk?: string | null;
}

const RankedArguments = z.array(z.object({ title: z.string(), severity: z.string() }));

/** The main risk in a stored case against. Null when it has no arguments or an old shape. */
export function mainRiskOf(stored: unknown): string | null {
  const parsed = RankedArguments.safeParse(stored);
  if (!parsed.success) return null;
  return (parsed.data.find((a) => a.severity === "thesis_breaking") ?? parsed.data[0])?.title ?? null;
}

export interface BearValue {
  readonly bearValue: Decimal;
  readonly currency: string;
  readonly versionNumber: number;
}

export interface OpportunityCardInputs {
  readonly ranking: OpportunityRanking;
  readonly securities: ReadonlyMap<string, { ticker: string; name: string; exchangeCode?: string }>;
  /** Latest published bear case per security. */
  readonly bearCases: ReadonlyMap<string, BearCaseSummary>;
  /** Bear-case value per share from the latest valuation version. */
  readonly bearValues: ReadonlyMap<string, BearValue>;
  /** "What would invalidate it" from the latest idea card, when answered. */
  readonly invalidation: ReadonlyMap<string, string>;
  /** Kill criteria of the current thesis's pillars. */
  readonly killCriteria: ReadonlyMap<string, readonly string[]>;
  readonly risk: ReadonlyMap<string, PriceRisk | null>;
  /** Held, watched or neither ("found": scored from Discover, search or research). */
  readonly followed?: ReadonlyMap<string, "held" | "watched">;
  /** Buy-below price per security, from the latest valuation and the required return. */
  readonly buyBelow?: ReadonlyMap<string, BuyBelow>;
  /** Latest stored close per security. */
  readonly prices?: ReadonlyMap<string, { close: Decimal; currency: CurrencyCode; date: PlainDate }>;
  /** Portfolio-fit warnings per security (see fitWarnings). */
  readonly fit?: ReadonlyMap<string, readonly string[]>;
}

export interface BuyBelow {
  readonly price: Decimal;
  readonly currency: CurrencyCode;
  /** Yearly return the price delivers: the required return plus the margin. */
  readonly targetReturn: Decimal;
  readonly years: number;
}

export interface OpportunityCard {
  securityId: string;
  ticker: string;
  /** Exchange code, such as "ASX"; null when not known. */
  exchange: string | null;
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
  /** What would prove the idea wrong: the idea card's answer, then thesis kill criteria. With neither, the main risk in the case against. */
  provenWrong: string[];
  followed: "held" | "watched" | "found";
  buyBelow: BuyBelow | null;
  price: { close: Decimal; currency: CurrencyCode; date: PlainDate } | null;
  fitWarnings: readonly string[];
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
    const written = [...(invalidation ? [invalidation] : []), ...(inputs.killCriteria.get(r.securityId) ?? [])];
    const mainRisk = inputs.bearCases.get(r.securityId)?.mainRisk;
    return {
      securityId: r.securityId,
      ticker,
      exchange: inputs.securities.get(r.securityId)?.exchangeCode ?? null,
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
      provenWrong: written.length > 0 || !mainRisk ? written : [`The main risk in the case against comes true: ${mainRisk.replace(/\.$/, "")}.`],
      followed: inputs.followed?.get(r.securityId) ?? "found",
      buyBelow: inputs.buyBelow?.get(r.securityId) ?? null,
      price: inputs.prices?.get(r.securityId) ?? null,
      fitWarnings: inputs.fit?.get(r.securityId) ?? [],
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

/**
 * The day a company became good enough for Orion's picks: the first run of its current unbroken stretch of runs that
 * clear the bar. `runs` are its opportunity scores, newest first. Null when the newest does not clear it, or when the
 * stretch goes back past the runs given.
 */
export function pickSince(runs: readonly Pick<ScoreRun, "asOf" | "verdict">[], complete: boolean): string | null {
  return pickStart(runs, complete)?.asOf ?? null;
}

/** The run that made a company one of Orion's picks: see `pickSince`. */
export function pickStart<R extends Pick<ScoreRun, "verdict">>(runs: readonly R[], complete: boolean): R | null {
  const clears = (r: R) => r.verdict !== null && clearsPicksBar({ score: r.verdict.score === null ? null : toDecimal(r.verdict.score), action: r.verdict.action });
  const end = runs.findIndex((r) => !clears(r));
  if (end === 0 || runs.length === 0) return null;
  if (end === -1) return complete ? runs.at(-1)! : null;
  return runs[end - 1]!;
}

/** Runs read per pick to find when it became one. */
export const PICK_HISTORY = 30;

/** For each pick, the day it became one; null when it has been one for longer than its last runs show. */
export async function loadPickDays(db: Database, userId: string, picks: readonly OpportunityCard[]): Promise<Map<string, string | null>> {
  const runs = scoreRunsRepository(db, userId);
  return new Map(
    await Promise.all(
      picks.map(async (p) => {
        const history = await runs.history(p.securityId, "opportunity", PICK_HISTORY);
        return [p.securityId, pickSince(history, history.length < PICK_HISTORY)] as const;
      }),
    ),
  );
}

/** At most this many picks a week. */
export const WEEKLY_PICKS = 5;

export interface WeeklyPicks {
  /** Up to WEEKLY_PICKS cards that clear the cut-off, best first. */
  readonly picks: readonly OpportunityCard[];
  /** The opportunity score a pick needs. */
  readonly cutoff: number;
}

/** Whether a score and its verdict are good enough for Orion's picks: at the cut-off or above, with an action that says to act now. */
export function clearsPicksBar({ score, action }: { readonly score: Decimal | null; readonly action: StoredVerdict["action"] | null }): boolean {
  return score !== null && score.greaterThanOrEqualTo(SCORE_CUTOFF) && (action === "buy_candidate" || action === "special_situation");
}

/**
 * Orion's picks for the week: the top cards whose opportunity score (after
 * the hard rules) is at least the cut-off and whose action says to act now
 * (a buy candidate or a special situation). Old runs stored without a verdict
 * never qualify, since no hard rules were checked. Empty when nothing clears
 * the bar: that is an answer, not a gap.
 */
export function weeklyPicks(cards: readonly OpportunityCard[], limit = WEEKLY_PICKS): WeeklyPicks {
  const picks = cards.filter(clearsPicksBar).slice(0, limit);
  return { picks, cutoff: SCORE_CUTOFF };
}

/** A pick in plain fields, for the weekly briefing and the Orion connector. */
export interface PickSummary {
  readonly securityId: string;
  readonly code: string;
  readonly exchange: string | null;
  readonly name: string;
  readonly followed: OpportunityCard["followed"];
  readonly opportunityScore: string;
  readonly action: string | null;
  readonly confidence: ConfidenceGrade;
  readonly scoredOn: string;
  readonly buyBelow: string | null;
  readonly price: string | null;
  /** True when today's price is at or below the buy-below price; null when either is missing or currencies differ. */
  readonly atOrBelowBuyBelow: boolean | null;
  readonly riskRating: number | null;
  readonly topReason: string;
  readonly bearCase: string | null;
  readonly provenWrongIf: string | null;
  readonly fitWarnings: readonly string[];
}

/** Why a company is a pick, in a sentence or two: how far its price is below the buy price, then what its score is strongest and weakest on. */
export function whyPicked(c: Pick<OpportunityCard, "price" | "buyBelow" | "reasons">): string {
  const gap = c.price && c.buyBelow && c.buyBelow.currency === c.price.currency && c.price.close.lessThan(c.buyBelow.price) ? toDecimal(1).minus(c.price.close.dividedBy(c.buyBelow.price)).times(100) : null;
  return [gap?.greaterThanOrEqualTo(1) ? `The price is ${gap.toFixed(0)}% below the most Orion would pay.` : null, c.reasons[0] && `${c.reasons[0].replace(/\.$/, "")}.`].filter(Boolean).join(" ");
}

export function pickSummaries(picks: readonly OpportunityCard[]): PickSummary[] {
  return picks.map((c) => ({
    securityId: c.securityId,
    code: c.ticker,
    exchange: c.exchange,
    name: c.name,
    followed: c.followed,
    opportunityScore: c.score.toFixed(1),
    action: c.action,
    confidence: c.confidence,
    scoredOn: c.asOf,
    buyBelow: c.buyBelow ? `${c.buyBelow.price.toFixed(2)} ${c.buyBelow.currency}` : null,
    price: c.price ? `${c.price.close.toFixed(2)} ${c.price.currency} (${c.price.date})` : null,
    atOrBelowBuyBelow: c.buyBelow && c.price && c.buyBelow.currency === c.price.currency ? c.price.close.lessThanOrEqualTo(c.buyBelow.price) : null,
    riskRating: c.risk?.rating.rating ?? null,
    topReason: whyPicked(c),
    bearCase: c.bearCase?.summary ?? null,
    provenWrongIf: c.provenWrong[0] ?? null,
    fitWarnings: c.fitWarnings,
  }));
}

/**
 * The buy-below price from a valuation's stored expected returns: the expected
 * value at the horizon is the version's price grown at its expected yearly
 * return, and buyBelowPrice works back from it. Null without a price, an
 * expected return for the horizon, or a required return.
 */
export function buyBelowFromExpected(expected: LatestExpectedReturn, requiredReturnPercent: Decimal | null): BuyBelow | null {
  const yearly = expected.expectedYearlyReturn?.[BUY_BELOW_HORIZON_YEARS];
  if (!expected.price || yearly === undefined || requiredReturnPercent === null) return null;
  const valueAtHorizon = expected.price.times(toDecimal(1).plus(yearly).pow(BUY_BELOW_HORIZON_YEARS));
  if (valueAtHorizon.isNegative()) return null;
  const b = buyBelowPrice(valueAtHorizon, requiredReturnPercent.dividedBy(100));
  return { price: b.price, currency: expected.currency, targetReturn: b.targetReturn, years: b.years };
}

/** Within this share of a limit counts as "close to it". */
const NEAR_LIMIT = toDecimal("0.75");

/**
 * Plain warnings on how a company would sit in the portfolio against the
 * investment policy's limits: already at or near the one-holding limit, its
 * sector at or near the sector limit, or no sector recorded to check.
 * Percentages are of today's priced holdings.
 */
export function fitWarnings(args: { heldPercent: Decimal; sector: string | null; sectorPercent: Decimal; limits: PolicyLimits; portfolioEmpty: boolean }): string[] {
  const { heldPercent, sector, sectorPercent, limits } = args;
  if (args.portfolioEmpty) return [];
  const pct = (d: Decimal) => `${d.toFixed(1)}%`;
  const out: string[] = [];
  const maxPos = limits.maxPositionPercent;
  if (maxPos && heldPercent.greaterThanOrEqualTo(maxPos)) out.push(`Already ${pct(heldPercent)} of your portfolio, at or over your ${maxPos.toString()}% limit for one holding.`);
  else if (maxPos && heldPercent.isPositive() && heldPercent.greaterThanOrEqualTo(maxPos.times(NEAR_LIMIT)))
    out.push(`Already ${pct(heldPercent)} of your portfolio: room for about ${maxPos.minus(heldPercent).toFixed(1)} points before your ${maxPos.toString()}% limit.`);
  const maxSector = limits.maxSectorPercent;
  if (sector === null) out.push("No sector recorded, so the sector limit is not checked.");
  else if (maxSector && sectorPercent.greaterThanOrEqualTo(maxSector)) out.push(`${sector} is already ${pct(sectorPercent)} of your portfolio, at or over your ${maxSector.toString()}% sector limit.`);
  else if (maxSector && sectorPercent.greaterThanOrEqualTo(maxSector.times(NEAR_LIMIT)))
    out.push(`${sector} is already ${pct(sectorPercent)} of your portfolio, close to your ${maxSector.toString()}% sector limit.`);
  return out;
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
  const prices = pricesRepository(db);
  const valuations = valuationsRepository(db, userId);
  const [securities, cards, values, closes, published, latest, expected, policy, snapshot, sectors, watchedItems] = await Promise.all([
    securityMasterRepository(db).findByIdsWithExchange(ids),
    ideasRepository(db, userId).latestCards(top),
    valuations.latestBearValues(),
    prices.closesBetween(top, addDays(asOf, -365), asOf),
    bearCasesRepository(db, userId).latestPublishedOf(top),
    prices.latestCloses(top, asOf),
    valuations.latestExpectedReturns(top),
    investmentPolicyRepository(db, userId).effective(),
    portfolioSnapshot(db, userId, asOf),
    sectorsRepository(db, userId).forSecurities(top),
    watchlistsRepository(db, userId).listAllItems(),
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
  for (const [id, row] of published) bearCases.set(id, { summary: row.summary, verdict: row.verdict, versionNumber: row.versionNumber, mainRisk: mainRiskOf(row.arguments) });
  const bearValues = new Map<string, BearValue>();
  for (const [id, v] of values) bearValues.set(id, { bearValue: v.bearValue, currency: v.currency, versionNumber: v.versionNumber });

  // Held, watched or found; and today's weights for the fit warnings.
  const followed = new Map<string, "held" | "watched">();
  for (const item of watchedItems) followed.set(item.security.id, "watched");
  const valueBy = new Map<string, Decimal>();
  for (const account of snapshot.accounts) {
    for (const h of account.valuation?.holdings ?? []) {
      if (h.quantity.isPositive()) followed.set(h.securityId, "held");
      if (h.marketValue !== null) valueBy.set(h.securityId, (valueBy.get(h.securityId) ?? toDecimal(0)).plus(h.marketValue));
    }
  }
  const heldSectors = await sectorsRepository(db, userId).forSecurities([...valueBy.keys()]);
  const total = [...valueBy.values()].reduce((a, b) => a.plus(b), toDecimal(0));
  const percentOf = (v: Decimal) => (total.isZero() ? toDecimal(0) : v.dividedBy(total).times(100));
  const sectorValue = new Map<string, Decimal>();
  for (const [id, v] of valueBy) {
    const sector = heldSectors.get(id);
    if (sector) sectorValue.set(sector, (sectorValue.get(sector) ?? toDecimal(0)).plus(v));
  }
  const fit = new Map<string, readonly string[]>();
  const buyBelow = new Map<string, BuyBelow>();
  const priceMap = new Map<string, { close: Decimal; currency: CurrencyCode; date: PlainDate }>();
  for (const id of top) {
    const sector = sectors.get(id) ?? null;
    fit.set(
      id,
      fitWarnings({
        heldPercent: percentOf(valueBy.get(id) ?? toDecimal(0)),
        sector,
        sectorPercent: sector ? percentOf(sectorValue.get(sector) ?? toDecimal(0)) : toDecimal(0),
        limits: policy,
        portfolioEmpty: total.isZero(),
      }),
    );
    const e = expected.get(id);
    const b = e ? buyBelowFromExpected(e, policy.requiredReturnPercent) : null;
    if (b) buyBelow.set(id, b);
    const close = latest.get(id);
    if (close) priceMap.set(id, { close: close.close, currency: close.currency, date: close.date });
  }
  return opportunityCards({ ranking, securities, bearCases, bearValues, invalidation, killCriteria, risk, followed, buyBelow, prices: priceMap, fit }, limit);
}
