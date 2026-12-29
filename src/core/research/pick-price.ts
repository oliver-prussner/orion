import type { PortfolioDatabase } from "@/core/portfolio";
import { scoreRunsRepository, type ScoreRun } from "@/core/db/repositories/score-runs";
import { computeScore, OPPORTUNITY_V1, toDecimal, type Decimal, type OpportunityVerdict, type PlainDate, type ScoreInputs } from "@/core/finance";
import { clearsPicksBar, type OpportunityCard } from "./opportunity-cards";
import { loadOpportunityFacts, verdictFor } from "./opportunity-facts";
import { judgedInputs } from "./opportunity-refresh";

/**
 * The share price at which a scored company would become one of Orion's picks:
 * the opportunity score is worked out again at lower and lower prices, with
 * every other figure and judgement unchanged, until it clears the picks' bar.
 * It answers "what am I waiting for?" when nothing is good enough today.
 */

/** Falls tried, in steps of this share of today's price. */
const STEP = toDecimal("0.05");
/** The deepest fall tried. A price that has more than halved is news, not a discount, and needs a new valuation. */
export const DEEPEST_FALL = toDecimal("0.5");
/** Halvings of the last step: 5% / 2^5, about 0.2% of today's price. */
const HALVINGS = 5;

export type PickPrice =
  /** It clears the bar at today's price. */
  | { readonly kind: "now" }
  /** It would clear the bar at this price; `fall` is the drop from today's price as a fraction. */
  | { readonly kind: "at"; readonly price: Decimal; readonly fall: Decimal }
  /** No price down to half of today's clears it. `bestScore` is the highest score on the way, `reasons` what the hard rules said there. */
  | { readonly kind: "not_by_price"; readonly bestScore: Decimal | null; readonly reasons: readonly string[] };

/** The highest price at or below today's that clears the picks' bar, to about 0.2% and never rounded up past it. */
export function findPickPrice(price: Decimal, verdictAt: (price: Decimal) => OpportunityVerdict): PickPrice {
  let best = verdictAt(price);
  if (clearsPicksBar(best)) return { kind: "now" };
  let above = price;
  for (let fall = STEP; fall.lessThanOrEqualTo(DEEPEST_FALL); fall = fall.plus(STEP)) {
    const tried = price.times(toDecimal(1).minus(fall));
    const verdict = verdictAt(tried);
    if (clearsPicksBar(verdict)) {
      let clears = tried;
      for (let i = 0; i < HALVINGS; i += 1) {
        const middle = clears.plus(above).dividedBy(2);
        if (clearsPicksBar(verdictAt(middle))) clears = middle;
        else above = middle;
      }
      return { kind: "at", price: clears, fall: toDecimal(1).minus(clears.dividedBy(price)) };
    }
    if (verdict.score && (!best.score || verdict.score.greaterThan(best.score))) best = verdict;
    above = tried;
  }
  return { kind: "not_by_price", bestScore: best.score, reasons: best.reasons };
}

export interface CompanyPickPrice {
  readonly result: PickPrice;
  readonly price: Decimal;
  readonly priceDate: PlainDate;
  readonly currency: string;
}

/** The pick price for one company from its latest opportunity score; null without a score of the current template or without a priced valuation. */
export async function loadPickPrice(db: PortfolioDatabase, userId: string, securityId: string, today: PlainDate, latest?: ScoreRun): Promise<CompanyPickPrice | null> {
  const run = latest ?? (await scoreRunsRepository(db, userId).history(securityId, "opportunity", 1))[0];
  if (!run || run.templateId !== OPPORTUNITY_V1.id || run.templateVersion !== OPPORTUNITY_V1.version) return null;
  const { at, factsAt, gates } = await loadOpportunityFacts(db, userId, securityId, today);
  if (!at || !at.price.greaterThan(0)) return null;
  const judged = judgedInputs(run);
  const result = findPickPrice(at.price, (price) => {
    const facts = factsAt(price);
    const inputs: ScoreInputs = { ...judged, ...facts.inputs };
    return verdictFor(computeScore(OPPORTUNITY_V1, inputs, today), inputs, facts, gates);
  });
  return { result, price: at.price, priceDate: at.date, currency: at.currency };
}

/** The pick price in one plain sentence, for the connector. */
export function pickPriceSentence(pick: CompanyPickPrice | null): string {
  if (!pick) return "Not known: it needs an opportunity score and a valuation with a price.";
  const { result, currency } = pick;
  if (result.kind === "now") return `Good enough to be one of Orion's picks at the price of ${pick.price.toFixed(2)} ${currency} on ${pick.priceDate}.`;
  if (result.kind === "at") {
    return `Becomes one of Orion's picks at about ${result.price.toFixed(2)} ${currency}, ${result.fall.times(100).toFixed(0)}% below the price of ${pick.price.toFixed(2)} on ${pick.priceDate}, if nothing else changes.`;
  }
  return `A lower price alone would not make it a pick, down to half today's price.${result.reasons.length > 0 ? ` ${result.reasons.join(" ")}` : ""}`;
}

/** How many of the best-scored companies "what to wait for" looks at. */
export const WAIT_FOR_SHOWN = 3;

export interface WaitFor {
  readonly securityId: string;
  readonly code: string;
  /** "17.20 AUD". */
  readonly price: string;
  /** Whole percent below today's price. */
  readonly percentLower: string;
}

/** With no picks today: which of the best-scored companies would become one at a lower price, the smallest fall first. `looked` is how many were tried. */
export async function loadWaitFor(db: PortfolioDatabase, userId: string, cards: readonly Pick<OpportunityCard, "securityId" | "ticker">[], today: PlainDate): Promise<{ readonly looked: number; readonly waiting: readonly WaitFor[] }> {
  const best = cards.slice(0, WAIT_FOR_SHOWN);
  const found = await Promise.all(best.map(async (card) => ({ card, pick: await loadPickPrice(db, userId, card.securityId, today) })));
  const waiting = found
    .flatMap(({ card, pick }) => (pick?.result.kind === "at" ? [{ card, currency: pick.currency, price: pick.result.price, fall: pick.result.fall }] : []))
    .sort((a, b) => a.fall.comparedTo(b.fall))
    .map((w): WaitFor => ({ securityId: w.card.securityId, code: w.card.ticker, price: `${w.price.toFixed(2)} ${w.currency}`, percentLower: w.fall.times(100).toFixed(0) }));
  return { looked: best.length, waiting };
}
