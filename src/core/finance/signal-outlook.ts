import { addDays, addMonths, compareDates, type PlainDate } from "./dates";
import { Decimal, toDecimal, type DecimalInput } from "./decimal";
import { PICK_PRICE_WINDOW_DAYS, pickOutcome, type PickPriceFacts, type PriceClose } from "./pick-track-record";

/**
 * Outcome estimates for signals (D-054): what usually follows this kind of
 * event, stated as a range around the market's return, and later measured
 * against what happened. The centre is a published average effect, cut because
 * published effects shrink once known; the width is the share's own volatility.
 * Pure. Every figure is a return over or under the benchmark, as a fraction.
 */

export const OUTLOOK_HORIZONS_MONTHS = [1, 3, 6, 12] as const;
export type OutlookHorizon = (typeof OUTLOOK_HORIZONS_MONTHS)[number];

/** Share of a published effect kept: returns were 58% lower after publication (McLean and Pontiff 2016). */
export const PUBLISHED_EFFECT_KEPT = "0.42";
/** Used, and said so, when a share has too little price history to measure its own volatility. */
export const ASSUMED_VOLATILITY = "0.60";
/** Measured volatility is held inside these bounds, so an unadjusted split or a stale price cannot set the range. */
export const VOLATILITY_BOUNDS = { low: "0.15", high: "1.50" } as const;
/** Half of a normal distribution lies within this many standard deviations of its centre. */
const HALF = "0.674490";
/** 80% lies within this many. */
const FOUR_FIFTHS = "1.281552";

/** Standard normal cumulative probability (Abramowitz and Stegun 26.2.17, error below 0.0000001). */
export function normalCdf(z: DecimalInput): Decimal {
  const x = toDecimal(z);
  const a = x.abs();
  if (a.greaterThan(8)) return toDecimal(x.isNegative() ? 0 : 1);
  const t = toDecimal(1).dividedBy(a.times("0.2316419").plus(1));
  const poly = ["1.330274429", "-1.821255978", "1.781477937", "-0.356563782", "0.319381530"].reduce((sum, c) => sum.times(t).plus(c), toDecimal(0)).times(t);
  const density = a.pow(2).dividedBy(-2).exp().times("0.3989422804014327");
  const upper = density.times(poly);
  return x.isNegative() ? upper : toDecimal(1).minus(upper);
}

export interface OutlookEstimate {
  readonly months: OutlookHorizon;
  /** Centre of the range: the published effect after the cut and Orion's own results, zero when neither is known. */
  readonly expected: Decimal;
  /** Half the time the result should land between these. */
  readonly low50: Decimal;
  readonly high50: Decimal;
  /** One time in ten it should be worse than this, one in ten better than `high80`. */
  readonly low80: Decimal;
  readonly high80: Decimal;
  /** Chance of beating the benchmark. */
  readonly beatProbability: Decimal;
}

/** Orion's own settled results for one kind and direction of signal at one horizon. */
export interface OwnResults {
  readonly measured: number;
  readonly averageExcess: Decimal | null;
}

/** Own results count only from this many: fewer is noise. */
export const MIN_RESULTS_TO_LEARN = 10;
/** How many of Orion's own results the published effect is worth when the two are combined. */
export const PUBLISHED_WEIGHT = 20;

/**
 * The centre of the range: the published effect after the cut, moved towards
 * Orion's own average as results settle. With 10 results the own average
 * weighs a third, with 20 a half; below 10 it is ignored.
 */
export function learnedEffect(published: DecimalInput, own: OwnResults | undefined, kept: DecimalInput = PUBLISHED_EFFECT_KEPT): Decimal {
  const prior = toDecimal(published).times(kept);
  if (!own?.averageExcess || own.measured < MIN_RESULTS_TO_LEARN) return prior;
  return prior.times(PUBLISHED_WEIGHT).plus(own.averageExcess.times(own.measured)).dividedBy(PUBLISHED_WEIGHT + own.measured);
}

/**
 * What a rule did in Orion's own test on past data, kept only as far as chance
 * allows: moved one standard error towards zero, and zero when that crosses it.
 */
export function cautiousAverage(mean: DecimalInput, standardError: DecimalInput): Decimal {
  const m = toDecimal(mean);
  const left = m.abs().minus(toDecimal(standardError).abs());
  return left.greaterThan(0) ? (m.isNegative() ? left.negated() : left) : toDecimal(0);
}

/**
 * `effect` holds the published average excess return per horizon (fractions,
 * before the cut); null when no study supports one. `own` holds Orion's settled
 * results per horizon, known on the day of the estimate. `kept` is the share of
 * `effect` used: less than all for a study, all of it for Orion's own test on
 * past data, which already starts after the news was public (D-059).
 */
export function outlookEstimates(
  effect: Readonly<Record<OutlookHorizon, DecimalInput>> | null,
  annualVolatility: DecimalInput,
  own: ReadonlyMap<OutlookHorizon, OwnResults> = new Map(),
  kept: DecimalInput = PUBLISHED_EFFECT_KEPT,
): OutlookEstimate[] {
  const vol = toDecimal(annualVolatility);
  if (!vol.greaterThan(0)) throw new Error("Volatility must be above zero.");
  // A share cannot lose more than everything; the benchmark's own return is left out of this floor.
  const floor = (d: Decimal) => Decimal.max(d, -1).toDecimalPlaces(4);
  return OUTLOOK_HORIZONS_MONTHS.map((months) => {
    const expected = learnedEffect(effect?.[months] ?? 0, own.get(months), kept);
    const spread = vol.times(toDecimal(months).dividedBy(12).sqrt());
    return {
      months,
      expected: expected.toDecimalPlaces(4),
      low50: floor(expected.minus(spread.times(HALF))),
      high50: floor(expected.plus(spread.times(HALF))),
      low80: floor(expected.minus(spread.times(FOUR_FIFTHS))),
      high80: floor(expected.plus(spread.times(FOUR_FIFTHS))),
      beatProbability: normalCdf(expected.dividedBy(spread)).toDecimalPlaces(4),
    };
  });
}

/** Measured volatility held inside the bounds. */
export function boundedVolatility(measured: Decimal): Decimal {
  return Decimal.min(Decimal.max(measured, VOLATILITY_BOUNDS.low), VOLATILITY_BOUNDS.high).toDecimalPlaces(4);
}

export interface RecordedOutlook {
  readonly id: string;
  readonly securityId: string;
  readonly code: string;
  readonly kind: string;
  readonly direction: "opportunity" | "warning";
  /** The day the estimate was made; entry is the first close after it, the earliest anyone acting on it could buy at. */
  readonly madeOn: PlainDate;
  readonly benchmarkSecurityId: string | null;
  readonly estimates: readonly OutlookEstimate[];
}

export type OutlookResult =
  | { readonly status: "pending"; readonly due: PlainDate }
  | { readonly status: "no_price"; readonly due: PlainDate }
  | { readonly status: "done"; readonly due: PlainDate; readonly excess: Decimal; readonly beat: boolean; readonly inHalfRange: boolean; readonly brier: Decimal };

/** The first close after `date`, if one follows within the price window. */
export function firstCloseAfter(closes: readonly PriceClose[] | undefined, date: PlainDate): PriceClose | null {
  let best: PriceClose | null = null;
  for (const c of closes ?? []) {
    if (compareDates(c.date, date) <= 0) continue;
    if (!best || compareDates(c.date, best.date) < 0) best = c;
  }
  return best && compareDates(best.date, addDays(date, PICK_PRICE_WINDOW_DAYS)) <= 0 ? best : null;
}

/** What happened to one estimate at one horizon, over or under the benchmark. */
export function outlookResult(o: RecordedOutlook, estimate: OutlookEstimate, today: PlainDate, facts: PickPriceFacts): OutlookResult {
  const entry = firstCloseAfter(facts.closes.get(o.securityId), o.madeOn);
  if (!entry) {
    const due = addMonths(o.madeOn, estimate.months);
    return { status: compareDates(due, today) > 0 ? "pending" : "no_price", due };
  }
  const outcome = pickOutcome(
    {
      id: o.id,
      securityId: o.securityId,
      code: o.code,
      weekOf: o.madeOn,
      entryDate: entry.date,
      entryPrice: entry.close,
      currency: entry.currency,
      benchmarkSecurityId: o.benchmarkSecurityId,
      benchmarkLabel: null,
      topReason: "",
      bearCase: null,
      provenWrongIf: null,
    },
    estimate.months,
    today,
    facts,
  );
  if (outcome.status === "pending") return outcome;
  if (outcome.status === "no_price" || outcome.excess === null) return { status: "no_price", due: outcome.due };
  const beat = outcome.excess.greaterThan(0);
  return {
    status: "done",
    due: outcome.due,
    excess: outcome.excess,
    beat,
    inHalfRange: outcome.excess.greaterThanOrEqualTo(estimate.low50) && outcome.excess.lessThanOrEqualTo(estimate.high50),
    brier: estimate.beatProbability.minus(beat ? 1 : 0).pow(2),
  };
}

/** Below this many measured results a hit rate says little; screens say so. */
export const MIN_RESULTS_TO_JUDGE = 20;

export interface SignalKindRecord {
  readonly kind: string;
  readonly direction: "opportunity" | "warning";
  readonly months: OutlookHorizon;
  readonly measured: number;
  /** Went the way the signal pointed: beat the benchmark for an opportunity, lagged it for a warning. */
  readonly right: number;
  readonly averageExcess: Decimal | null;
  readonly averageExpected: Decimal | null;
  /** Results inside the half range; about half should be. */
  readonly inHalfRange: number;
  /** Average squared error of the beat probability; 0.25 is a coin toss. */
  readonly brier: Decimal | null;
  readonly pending: number;
  readonly missingPrice: number;
}

const average = (values: readonly Decimal[]): Decimal | null => (values.length === 0 ? null : values.reduce((s, v) => s.plus(v), toDecimal(0)).dividedBy(values.length));

/** Record per signal kind, direction and horizon, in the order kinds first appear. */
export function signalTrackRecord(outlooks: readonly RecordedOutlook[], today: PlainDate, facts: PickPriceFacts): SignalKindRecord[] {
  const groups = new Map<string, RecordedOutlook[]>();
  for (const o of outlooks) {
    const key = `${o.kind}|${o.direction}`;
    groups.set(key, [...(groups.get(key) ?? []), o]);
  }
  return [...groups.values()].flatMap((group) =>
    OUTLOOK_HORIZONS_MONTHS.map((months): SignalKindRecord => {
      const rows = group.flatMap((o) => {
        const estimate = o.estimates.find((e) => e.months === months);
        return estimate ? [{ estimate, result: outlookResult(o, estimate, today, facts) }] : [];
      });
      const done = rows.flatMap((r) => (r.result.status === "done" ? [{ estimate: r.estimate, result: r.result }] : []));
      const { kind, direction } = group[0]!;
      return {
        kind,
        direction,
        months,
        measured: done.length,
        right: done.filter((d) => d.result.beat === (direction === "opportunity")).length,
        averageExcess: average(done.map((d) => d.result.excess)),
        averageExpected: average(done.map((d) => d.estimate.expected)),
        inHalfRange: done.filter((d) => d.result.inHalfRange).length,
        brier: average(done.map((d) => d.result.brier)),
        pending: rows.filter((r) => r.result.status === "pending").length,
        missingPrice: rows.filter((r) => r.result.status === "no_price").length,
      };
    }),
  );
}
