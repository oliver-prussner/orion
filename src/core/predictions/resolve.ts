import {
  addDays,
  annualisedReturn,
  brierScore,
  compareDates,
  nearestOutcome,
  realisedValuePerShare,
  toDecimal,
  type Decimal,
  type PlainDate,
} from "@/core/finance";
import type { ExpectedReturnPrediction, PredictionKind, ScenarioPrediction } from "./from-valuation";

/**
 * Resolves one due prediction against stored prices and corporate actions
 * (issue #196). Pure. Returns `waiting` with a reason when it cannot be
 * resolved yet; nothing is guessed.
 */

/** The close used must be no more than this many days before the resolution date. */
export const RESOLUTION_PRICE_WINDOW_DAYS = 10;

export interface PredictionToResolve {
  readonly kind: PredictionKind;
  readonly horizonYears: number;
  readonly madeOn: PlainDate;
  readonly resolvesOn: PlainDate;
  readonly prediction: ScenarioPrediction | ExpectedReturnPrediction;
}

export interface MarketFacts {
  /** Last close on or before the resolution date, or null. */
  readonly close: { readonly date: PlainDate; readonly close: Decimal; readonly currency: string } | null;
  readonly splits: readonly { readonly exDate: PlainDate; readonly from: Decimal; readonly to: Decimal }[];
  readonly dividends: readonly { readonly exDate: PlainDate; readonly amount: Decimal; readonly currency: string }[];
}

export interface ResolutionOutcome {
  readonly closeDate: string;
  readonly close: string;
  readonly currency: string;
  readonly shares: string;
  readonly dividends: string;
  /** Dividends left out because they were paid in another currency. */
  readonly dividendsSkipped: number;
  readonly realisedValue: string;
  readonly realisedYearlyReturn: string;
  /** Scenario predictions: the scenario that came closest. */
  readonly nearestScenario?: string;
}

export type ResolutionResult =
  | { readonly status: "waiting"; readonly reason: string }
  | { readonly status: "resolved"; readonly resolvedOn: PlainDate; readonly outcome: ResolutionOutcome; readonly brierScore: Decimal | null; readonly error: Decimal | null };

export function resolvePrediction(p: PredictionToResolve, today: PlainDate, facts: MarketFacts): ResolutionResult {
  if (compareDates(today, p.resolvesOn) < 0) return { status: "waiting", reason: `Resolves on ${p.resolvesOn}.` };
  const close = facts.close;
  if (!close || compareDates(close.date, p.resolvesOn) > 0 || compareDates(close.date, addDays(p.resolvesOn, -RESOLUTION_PRICE_WINDOW_DAYS)) < 0) {
    return { status: "waiting", reason: `No stored close in the ${RESOLUTION_PRICE_WINDOW_DAYS} days up to ${p.resolvesOn}.` };
  }
  const currency = p.prediction.currency;
  if (close.currency !== currency) return { status: "waiting", reason: `The stored close is in ${close.currency}, the prediction in ${currency}.` };

  const sameCurrency = facts.dividends.filter((d) => d.currency === currency);
  const realised = realisedValuePerShare(close.close, p.madeOn, close.date, facts.splits, sameCurrency);
  const realisedYearlyReturn = annualisedReturn(p.prediction.price, realised.total, p.horizonYears);
  const base: ResolutionOutcome = {
    closeDate: close.date,
    close: close.close.toString(),
    currency,
    shares: realised.shares.toString(),
    dividends: realised.dividends.toString(),
    dividendsSkipped: facts.dividends.filter((d) => d.currency !== currency && compareDates(d.exDate, p.madeOn) > 0 && compareDates(d.exDate, close.date) <= 0).length,
    realisedValue: realised.total.toString(),
    realisedYearlyReturn: realisedYearlyReturn.toString(),
  };

  if (p.kind === "scenario_probabilities") {
    const s = p.prediction as ScenarioPrediction;
    const index = nearestOutcome(s.scenarios.map((x) => x.valueAtHorizon), realised.total);
    return {
      status: "resolved",
      resolvedOn: close.date,
      outcome: { ...base, nearestScenario: s.scenarios[index]!.name },
      brierScore: brierScore(s.scenarios.map((x) => x.probability), index),
      error: null,
    };
  }
  const e = p.prediction as ExpectedReturnPrediction;
  return { status: "resolved", resolvedOn: close.date, outcome: base, brierScore: null, error: realisedYearlyReturn.minus(toDecimal(e.annualReturn)) };
}
