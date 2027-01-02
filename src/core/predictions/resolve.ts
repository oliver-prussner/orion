import {
  addDays,
  annualisedReturn,
  brierScore,
  compareDates,
  nearestOnFundamentals,
  nearestOutcome,
  normalisePeriod,
  realisedValuePerShare,
  toDecimal,
  type Decimal,
  type PlainDate,
  type ReadWindow,
} from "@/core/finance";
import type { ExpectedReturnPrediction, FundamentalsPrediction, PredictionKind, ResolutionRule, ScenarioPrediction } from "./from-valuation";

/**
 * Resolves one due prediction (issue #196; method 2, D-034). Scenario
 * probabilities resolve on reported results; price convergence and expected
 * returns on stored prices and corporate actions. Pure. Returns `waiting` with
 * a reason when it cannot be resolved yet; nothing is guessed.
 */

/** The close used must be no more than this many days before the resolution date. */
export const RESOLUTION_PRICE_WINDOW_DAYS = 10;

/** A resolution is never rewritten, so it waits this long for the dividends up to the close to be read. */
export const DIVIDENDS_WAIT_DAYS = 60;

export interface PredictionToResolve {
  readonly kind: PredictionKind;
  readonly horizonYears: number;
  readonly madeOn: PlainDate;
  readonly resolvesOn: PlainDate;
  readonly prediction: ScenarioPrediction | FundamentalsPrediction | ExpectedReturnPrediction;
  readonly resolutionRule: ResolutionRule;
}

export interface MarketFacts {
  /** Last close on or before the resolution date, or null. */
  readonly close: { readonly date: PlainDate; readonly close: Decimal; readonly currency: string } | null;
  readonly splits: readonly { readonly exDate: PlainDate; readonly from: Decimal; readonly to: Decimal }[];
  readonly dividends: readonly { readonly exDate: PlainDate; readonly amount: Decimal; readonly currency: string }[];
  /** The days the dividends were read for; absent when never read. */
  readonly read?: ReadWindow;
  /** Reported results recorded in Orion's outcomes store (whole currency units). */
  readonly reported?: readonly { readonly fiscalPeriod: string; readonly metric: string; readonly value: Decimal; readonly currency: string }[];
}

/** What happened to a scenario prediction resolved on reported results. */
export interface FundamentalsOutcome {
  readonly basis: "fundamentals";
  readonly fiscalPeriod: string;
  readonly currency: string;
  readonly reported: readonly { readonly metric: string; readonly value: string }[];
  /** Average relative distance of each scenario from the reported figures. */
  readonly distances: Readonly<Record<string, string>>;
  readonly nearestScenario: string;
  /** Brier score of each of the three independent passes, when the probabilities were their median (issue #242). */
  readonly passBrierScores?: readonly string[];
}

export interface ResolutionOutcome {
  /** Absent on rows resolved before method 2; always the price. */
  readonly basis?: "price";
  readonly closeDate: string;
  readonly close: string;
  readonly currency: string;
  readonly shares: string;
  readonly dividends: string;
  /** Dividends left out because they were paid in another currency. */
  readonly dividendsSkipped: number;
  /** True when Orion gave up waiting for the dividends to be read, so the return may be too low. */
  readonly dividendsUnread?: true;
  readonly realisedValue: string;
  readonly realisedYearlyReturn: string;
  /** Scenario predictions: the scenario that came closest. */
  readonly nearestScenario?: string;
}

export type ResolutionResult =
  | { readonly status: "waiting"; readonly reason: string }
  | { readonly status: "resolved"; readonly resolvedOn: PlainDate; readonly outcome: ResolutionOutcome | FundamentalsOutcome; readonly brierScore: Decimal | null; readonly error: Decimal | null };

function resolveOnFundamentals(p: PredictionToResolve, today: PlainDate, facts: MarketFacts): ResolutionResult {
  if (compareDates(today, p.resolvesOn) < 0) return { status: "waiting", reason: `Checked from ${p.resolvesOn}.` };
  const f = p.prediction as FundamentalsPrediction;
  const { fiscalPeriod, metrics } = f.target;
  const found = metrics.map((m) => (facts.reported ?? []).find((r) => normalisePeriod(r.fiscalPeriod) === normalisePeriod(fiscalPeriod) && r.metric === m.metric));
  const missing = metrics.filter((_, i) => !found[i]).map((m) => m.metric);
  if (missing.length > 0) return { status: "waiting", reason: `Waiting for reported ${missing.join(" and ")} for ${fiscalPeriod} in the outcomes store.` };
  const other = found.find((r) => r!.currency !== f.currency);
  if (other) return { status: "waiting", reason: `${fiscalPeriod} results are recorded in ${other.currency}, the forecast in ${f.currency}.` };
  const names = f.scenarios.map((s) => s.name);
  let nearest: { index: number; distances: Decimal[] };
  try {
    nearest = nearestOnFundamentals(
      names.map((n) => metrics.map((m) => m[n])),
      found.map((r) => r!.value),
    );
  } catch (error) {
    return { status: "waiting", reason: error instanceof Error ? error.message : "The reported figures cannot be compared." };
  }
  return {
    status: "resolved",
    resolvedOn: today,
    outcome: {
      basis: "fundamentals",
      fiscalPeriod,
      currency: f.currency,
      reported: metrics.map((m, i) => ({ metric: m.metric, value: found[i]!.value.toString() })),
      distances: Object.fromEntries(names.map((n, i) => [n, nearest.distances[i]!.toString()])),
      nearestScenario: names[nearest.index]!,
      ...(f.passes ? { passBrierScores: f.passes.map((pass) => brierScore(names.map((n) => pass[n]), nearest.index).toString()) } : {}),
    },
    brierScore: brierScore(f.scenarios.map((x) => x.probability), nearest.index),
    error: null,
  };
}

export function resolvePrediction(p: PredictionToResolve, today: PlainDate, facts: MarketFacts): ResolutionResult {
  if (p.resolutionRule.rule === "scenario_fundamentals") return resolveOnFundamentals(p, today, facts);
  if (compareDates(today, p.resolvesOn) < 0) return { status: "waiting", reason: `Resolves on ${p.resolvesOn}.` };
  const close = facts.close;
  if (!close || compareDates(close.date, p.resolvesOn) > 0 || compareDates(close.date, addDays(p.resolvesOn, -RESOLUTION_PRICE_WINDOW_DAYS)) < 0) {
    return { status: "waiting", reason: `No price from the ${RESOLUTION_PRICE_WINDOW_DAYS} days up to ${p.resolvesOn}.` };
  }
  const currency = p.prediction.currency;
  const startPrice = p.prediction.price;
  if (close.currency !== currency) return { status: "waiting", reason: `The latest price is in ${close.currency}, the prediction in ${currency}.` };

  const allRead = facts.read !== undefined && compareDates(facts.read.from, addDays(p.madeOn, 1)) <= 0 && compareDates(facts.read.to, close.date) >= 0;
  if (!allRead && compareDates(today, addDays(p.resolvesOn, DIVIDENDS_WAIT_DAYS)) < 0) return { status: "waiting", reason: `Waiting for the dividends up to ${close.date} to be read.` };

  const sameCurrency = facts.dividends.filter((d) => d.currency === currency);
  const realised = realisedValuePerShare(close.close, p.madeOn, close.date, facts.splits, sameCurrency);
  const realisedYearlyReturn = annualisedReturn(startPrice, realised.total, p.horizonYears);
  const base: ResolutionOutcome = {
    closeDate: close.date,
    close: close.close.toString(),
    currency,
    shares: realised.shares.toString(),
    dividends: realised.dividends.toString(),
    dividendsSkipped: facts.dividends.filter((d) => d.currency !== currency && compareDates(d.exDate, p.madeOn) > 0 && compareDates(d.exDate, close.date) <= 0).length,
    ...(allRead ? {} : { dividendsUnread: true as const }),
    realisedValue: realised.total.toString(),
    realisedYearlyReturn: realisedYearlyReturn.toString(),
  };

  if (p.resolutionRule.rule === "scenario_nearest") {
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
